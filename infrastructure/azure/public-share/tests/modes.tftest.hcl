mock_provider "azurerm" {
  override_during = plan

  mock_resource "azurerm_storage_account" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/test-hub-share/providers/Microsoft.Storage/storageAccounts/testhubpub"
    }
  }

  mock_resource "azurerm_container_app_environment" {
    defaults = {
      default_domain = "calm-1234.eastus2.azurecontainerapps.io"
      id             = "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/test-hub-share/providers/Microsoft.App/managedEnvironments/test-hub-share-environment"
    }
  }

  mock_resource "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/test-hub-share/providers/Microsoft.ManagedIdentity/userAssignedIdentities/test-hub-share"
      principal_id = "00000000-0000-0000-0000-000000000002"
      client_id    = "00000000-0000-0000-0000-000000000003"
    }
  }

  mock_resource "azurerm_container_app" {
    defaults = {
      id                            = "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/test-hub-share/providers/Microsoft.App/containerApps/test-hub-share"
      custom_domain_verification_id = "VERIFICATIONID"
    }
  }
}

variables {
  subscription_id     = "00000000-0000-0000-0000-000000000001"
  resource_group_name = "test-hub-rg"
  location            = "eastus2"
  name                = "test-hub"
  owner               = "test-team"
  acr_id              = "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/test-hub-foundation/providers/Microsoft.ContainerRegistry/registries/testhubregistry"
  registry_server     = "testhubregistry.azurecr.io"
  image               = "testhubregistry.azurecr.io/replica-hub@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  writer_principal_id = "00000000-0000-0000-0000-000000000004"
}

run "enable_the_reader_on_its_generated_hostname" {
  command = plan

  variables {
    reader = "enabled"
  }

  assert {
    condition = (
      one(azurerm_container_app.reader[0].ingress).external_enabled &&
      !one(azurerm_container_app.reader[0].ingress).allow_insecure_connections &&
      one(azurerm_container_app.reader[0].ingress).target_port == 3003 &&
      one(azurerm_container_app.reader[0].template[0].container).command == tolist(["node", "dist/server/scripts/start-public-share-reader/index.js"]) &&
      one(azurerm_container_app.reader[0].template[0].container).image == var.image &&
      one(azurerm_container_app.reader[0].template[0].container).liveness_probe[0].transport == "TCP" &&
      length(azurerm_container_app_custom_domain.reader) == 0
    )
    error_message = "An enabled reader runs the pinned image's public share reader behind HTTPS-only ingress with a TCP liveness probe."
  }

  assert {
    condition = (
      output.share.generated_origin == "https://test-hub-share.calm-1234.eastus2.azurecontainerapps.io" &&
      output.share.custom_origin == null &&
      output.share.storage_account == "testhubpub" &&
      output.share.storage_container == "public-share-exports" &&
      { for setting in one(azurerm_container_app.reader[0].template[0].container).env : setting.name => setting.value } == {
        NODE_ENV                        = "production"
        HOST                            = "0.0.0.0"
        PORT                            = "3003"
        PUBLIC_SHARE_GENERATED_ORIGIN   = "https://test-hub-share.calm-1234.eastus2.azurecontainerapps.io"
        PUBLIC_SHARE_TRUSTED_PROXY_HOPS = "1"
        PUBLIC_SHARE_STORAGE_PROVIDER   = "azure"
        PUBLIC_SHARE_STORAGE_ACCOUNT    = "testhubpub"
        PUBLIC_SHARE_STORAGE_CONTAINER  = "public-share-exports"
        AZURE_CLIENT_ID                 = "00000000-0000-0000-0000-000000000003"
      } &&
      length(azurerm_container_app.reader[0].secret) == 0
    )
    error_message = "The reader gets only its own settings and no secrets, so it never holds Hub's settings or credentials."
  }

  assert {
    condition = (
      azurerm_role_assignment.writer[0].principal_id == var.writer_principal_id &&
      azurerm_role_assignment.writer[0].role_definition_name == "Storage Blob Data Contributor" &&
      azurerm_role_assignment.writer[0].scope == "${azurerm_storage_account.exports.id}/blobServices/default/containers/public-share-exports" &&
      azurerm_role_assignment.writer[0].principal_type == "ServicePrincipal"
    )
    error_message = "Hub's identity may create, overwrite, read and delete exports in the export container only."
  }
}

run "wait_for_dns_before_binding_a_custom_hostname" {
  command = plan

  variables {
    reader          = "enabled"
    custom_hostname = "share.example.net"
  }

  assert {
    condition = (
      length(azurerm_container_app_custom_domain.reader) == 0 &&
      output.share.custom_origin == null &&
      output.share.custom_domain_verification_id == "VERIFICATIONID" &&
      !contains([for setting in one(azurerm_container_app.reader[0].template[0].container).env : setting.name], "PUBLIC_SHARE_CUSTOM_ORIGIN")
    )
    error_message = "A custom hostname is neither bound nor accepted until its DNS records exist."
  }
}

run "bind_a_custom_hostname_and_keep_the_generated_origin" {
  command = plan

  variables {
    reader               = "enabled"
    custom_hostname      = "share.example.net"
    bind_custom_hostname = true
  }

  assert {
    condition = (
      azurerm_container_app_custom_domain.reader[0].name == "share.example.net" &&
      azurerm_container_app_custom_domain.reader[0].container_app_id == azurerm_container_app.reader[0].id &&
      output.share.custom_origin == "https://share.example.net" &&
      output.share.generated_origin == "https://test-hub-share.calm-1234.eastus2.azurecontainerapps.io" &&
      { for setting in one(azurerm_container_app.reader[0].template[0].container).env : setting.name => setting.value }["PUBLIC_SHARE_CUSTOM_ORIGIN"] == "https://share.example.net" &&
      { for setting in one(azurerm_container_app.reader[0].template[0].container).env : setting.name => setting.value }["PUBLIC_SHARE_GENERATED_ORIGIN"] == "https://test-hub-share.calm-1234.eastus2.azurecontainerapps.io"
    )
    error_message = "A bound custom hostname is accepted beside the generated origin, so existing links keep working."
  }
}

run "turning_sharing_off_closes_ingress_and_keeps_exports_and_hub_access" {
  command = plan

  variables {
    reader          = "disabled"
    custom_hostname = "share.example.net"
  }

  assert {
    condition = (
      length(azurerm_container_app.reader) == 1 &&
      length(azurerm_container_app.reader[0].ingress) == 0 &&
      length(azurerm_container_app_custom_domain.reader) == 0 &&
      !contains([for setting in one(azurerm_container_app.reader[0].template[0].container).env : setting.name], "PUBLIC_SHARE_CUSTOM_ORIGIN") &&
      azurerm_role_assignment.writer[0].principal_id == var.writer_principal_id &&
      azurerm_storage_container.exports.name == "public-share-exports"
    )
    error_message = "Off keeps the storage, the reader without ingress or its hostname, and Hub's grant so it can revoke and delete copies."
  }
}

run "rollback_removes_the_reader_and_its_grants_but_keeps_exports_and_hub_access" {
  command = plan

  variables {
    reader = "absent"
  }

  assert {
    condition = (
      length(azurerm_container_app.reader) == 0 &&
      length(azurerm_container_app_custom_domain.reader) == 0 &&
      length(azurerm_role_assignment.image_pull) == 0 &&
      length(azurerm_role_assignment.reader_exports) == 0 &&
      azurerm_role_assignment.writer[0].principal_id == var.writer_principal_id &&
      output.share.generated_origin == null &&
      output.share.generated_hostname == null &&
      azurerm_storage_account.exports.name == "testhubpub" &&
      azurerm_storage_container.exports.name == "public-share-exports" &&
      azurerm_user_assigned_identity.reader.name == "test-hub-share" &&
      azurerm_container_app_environment.share.name == "test-hub-share-environment"
    )
    error_message = "Rollback removes the reader app and its grants, reports no reader origin, and keeps the storage, environment, identity and Hub's grant."
  }
}
