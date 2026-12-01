terraform {
  required_version = ">= 1.13.0, < 2.0.0"

  backend "azurerm" {}

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "= 4.50.0"
    }
  }
}

provider "azurerm" {
  subscription_id                 = var.subscription_id
  storage_use_azuread             = true
  resource_provider_registrations = "none"
  features {
    resource_group {
      prevent_deletion_if_contains_resources = true
    }
  }
}

variable "subscription_id" {
  type = string
}

variable "resource_group_name" {
  description = "Hub's resource group. Only its Log Analytics workspace is reused."
  type        = string
}

variable "location" {
  type = string
}

variable "name" {
  type = string
}

variable "owner" {
  type = string
}

variable "acr_id" {
  type = string
}

variable "registry_server" {
  type = string
}

variable "image" {
  type = string
  validation {
    condition     = startswith(var.image, "${var.registry_server}/") && can(regex("^[a-z0-9][a-z0-9.:/-]+@sha256:[a-f0-9]{64}$", var.image))
    error_message = "Use an immutable image digest from the installation registry."
  }
}

variable "reader" {
  description = "absent removes the reader app and its grants, disabled keeps a placeholder without ingress, enabled serves public shares."
  type        = string
  default     = "disabled"
  nullable    = false
  validation {
    condition     = contains(["absent", "disabled", "enabled"], var.reader)
    error_message = "Set reader to absent, disabled, or enabled."
  }
}

variable "custom_hostname" {
  type    = string
  default = null
  validation {
    condition     = var.custom_hostname == null || (can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$", var.custom_hostname)) && !endswith(".${coalesce(var.custom_hostname, "-")}", ".azurecontainerapps.io"))
    error_message = "Use one lowercase DNS hostname outside azurecontainerapps.io, without a wildcard, scheme, or port."
  }
}

variable "bind_custom_hostname" {
  description = "Add the custom hostname to the reader after its DNS records exist."
  type        = bool
  default     = false
  nullable    = false
}

variable "writer_principal_id" {
  description = "Hub workload identity that writes and revokes exports. Null keeps Hub's grant absent."
  type        = string
  default     = null
}

locals {
  share_name   = "${var.name}-share"
  enabled      = var.reader == "enabled"
  present      = var.reader != "absent"
  workspace_id = "/subscriptions/${var.subscription_id}/resourceGroups/${var.resource_group_name}/providers/Microsoft.OperationalInsights/workspaces/${var.name}-logs"
  container_id = "${azurerm_storage_account.exports.id}/blobServices/default/containers/${azurerm_storage_container.exports.name}"
  # Every link keeps working on the generated origin after a custom domain is added.
  generated_origin = "https://${local.share_name}.${azurerm_container_app_environment.share.default_domain}"
  custom_origin    = local.enabled && var.bind_custom_hostname && var.custom_hostname != null ? "https://${var.custom_hostname}" : null
  # Exact text the wizard compares with Azure before accepting a grant.
  without_listing = trimspace(<<-EOT
    (
      (
        !(ActionMatches{'Microsoft.Storage/storageAccounts/blobServices/containers/blobs/read'} AND SubOperationMatches{'Blob.List'})
      )
    )
  EOT
  )
  disabled_command = ["node", "-e", "require('node:net').createServer(socket => socket.destroy()).listen(3003, '0.0.0.0')"]
  # Only the reader's own settings: it refuses to start beside any Hub setting.
  reader_environment = local.enabled ? merge({
    NODE_ENV                        = "production"
    HOST                            = "0.0.0.0"
    PORT                            = "3003"
    PUBLIC_SHARE_GENERATED_ORIGIN   = local.generated_origin
    PUBLIC_SHARE_TRUSTED_PROXY_HOPS = "1"
    PUBLIC_SHARE_STORAGE_PROVIDER   = "azure"
    PUBLIC_SHARE_STORAGE_ACCOUNT    = azurerm_storage_account.exports.name
    PUBLIC_SHARE_STORAGE_CONTAINER  = azurerm_storage_container.exports.name
    AZURE_CLIENT_ID                 = azurerm_user_assigned_identity.reader.client_id
  }, local.custom_origin == null ? {} : { PUBLIC_SHARE_CUSTOM_ORIGIN = local.custom_origin }) : {}
  tags = {
    application  = "replica-hub"
    installation = var.name
    owner        = var.owner
    managed_by   = "terraform"
  }
}

resource "azurerm_resource_group" "share" {
  name     = local.share_name
  location = var.location
  tags     = local.tags

  lifecycle {
    prevent_destroy = true
  }
}

# Public export copies. Turning sharing off or removing the reader never deletes them.
resource "azurerm_storage_account" "exports" {
  name                            = "${replace(var.name, "-", "")}pub"
  location                        = var.location
  resource_group_name             = azurerm_resource_group.share.name
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  min_tls_version                 = "TLS1_2"
  https_traffic_only_enabled      = true
  allow_nested_items_to_be_public = false
  shared_access_key_enabled       = false
  default_to_oauth_authentication = true
  tags                            = local.tags

  # Copies are deleted within 24 hours of revocation, so blobs are not versioned or soft-deleted.
  # The container itself can be restored for a week.
  blob_properties {
    container_delete_retention_policy {
      days = 7
    }
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "azurerm_storage_container" "exports" {
  name                  = "public-share-exports"
  storage_account_id    = azurerm_storage_account.exports.id
  container_access_type = "private"

  lifecycle {
    prevent_destroy = true
  }
}

# Its own environment, without a subnet: no network path to Hub's database, Key Vault or storage.
resource "azurerm_container_app_environment" "share" {
  name                       = "${local.share_name}-environment"
  resource_group_name        = azurerm_resource_group.share.name
  location                   = var.location
  log_analytics_workspace_id = local.workspace_id
  logs_destination           = "log-analytics"
  tags                       = local.tags

  workload_profile {
    name                  = "Consumption"
    workload_profile_type = "Consumption"
    minimum_count         = 0
    maximum_count         = 0
  }

  lifecycle {
    prevent_destroy = true
    ignore_changes  = [infrastructure_resource_group_name]
  }
}

resource "azurerm_user_assigned_identity" "reader" {
  name                = local.share_name
  resource_group_name = azurerm_resource_group.share.name
  location            = var.location
  tags                = local.tags

  lifecycle {
    prevent_destroy = true
  }
}

resource "azurerm_role_assignment" "image_pull" {
  count                = local.present ? 1 : 0
  scope                = var.acr_id
  role_definition_name = "AcrPull"
  principal_id         = azurerm_user_assigned_identity.reader.principal_id
}

# The reader reads exports by exact key, but cannot list, write or delete them.
resource "azurerm_role_assignment" "reader_exports" {
  count                = local.present ? 1 : 0
  scope                = local.container_id
  role_definition_name = "Storage Blob Data Reader"
  principal_id         = azurerm_user_assigned_identity.reader.principal_id
  condition_version    = "2.0"
  condition            = local.without_listing
}

resource "azurerm_container_app" "reader" {
  count                        = local.present ? 1 : 0
  name                         = local.share_name
  resource_group_name          = azurerm_resource_group.share.name
  container_app_environment_id = azurerm_container_app_environment.share.id
  workload_profile_name        = "Consumption"
  revision_mode                = "Single"
  tags                         = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.reader.id]
  }

  registry {
    server   = var.registry_server
    identity = azurerm_user_assigned_identity.reader.id
  }

  dynamic "ingress" {
    for_each = local.enabled ? [1] : []
    content {
      external_enabled           = true
      allow_insecure_connections = false
      target_port                = 3003
      transport                  = "http"
      traffic_weight {
        latest_revision = true
        percentage      = 100
      }
    }
  }

  template {
    min_replicas = 1
    max_replicas = 1

    container {
      name   = local.enabled ? "reader" : "disabled"
      image  = var.image
      cpu    = 0.25
      memory = "0.5Gi"
      # The image runs as its non-root user. The disabled listener only checks that the image can start.
      command = local.enabled ? ["node", "dist/server/scripts/start-public-share-reader/index.js"] : local.disabled_command

      dynamic "env" {
        for_each = local.reader_environment
        content {
          name  = env.key
          value = env.value
        }
      }

      startup_probe {
        transport = "TCP"
        port      = 3003
      }

      readiness_probe {
        transport = "TCP"
        port      = 3003
      }

      liveness_probe {
        transport = "TCP"
        port      = 3003
      }
    }
  }

  lifecycle {
    precondition {
      condition     = !var.bind_custom_hostname || (local.enabled && var.custom_hostname != null)
      error_message = "Bind a custom hostname only to an enabled reader."
    }
  }

  depends_on = [azurerm_role_assignment.image_pull]
}

# Azure issues and binds the managed certificate after the wizard verifies DNS.
resource "azurerm_container_app_custom_domain" "reader" {
  count            = local.enabled && var.bind_custom_hostname ? 1 : 0
  name             = var.custom_hostname
  container_app_id = azurerm_container_app.reader[0].id

  lifecycle {
    ignore_changes = [certificate_binding_type, container_app_environment_certificate_id]
  }
}

# Hub creates, overwrites, reads and deletes exports, in this container only.
resource "azurerm_role_assignment" "writer" {
  count                = var.writer_principal_id != null ? 1 : 0
  scope                = local.container_id
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = var.writer_principal_id
  principal_type       = "ServicePrincipal"
}

output "share" {
  # The verification ID is published in DNS, so it is not secret.
  description = "Reader and export coordinates and the DNS values for a custom hostname. No credentials are emitted."
  value = {
    mode                          = var.reader
    generated_origin              = local.enabled ? local.generated_origin : null
    custom_origin                 = local.custom_origin
    generated_hostname            = local.enabled ? try(azurerm_container_app.reader[0].ingress[0].fqdn, null) : null
    custom_domain_verification_id = local.enabled ? try(nonsensitive(azurerm_container_app.reader[0].custom_domain_verification_id), null) : null
    storage_account               = azurerm_storage_account.exports.name
    storage_container             = azurerm_storage_container.exports.name
    app_name                      = local.share_name
    resource_group                = azurerm_resource_group.share.name
    environment_id                = azurerm_container_app_environment.share.id
  }
}
