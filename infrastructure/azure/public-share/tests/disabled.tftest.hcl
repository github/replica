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
}

run "a_disabled_reader_runs_without_ingress_and_hub_gets_no_access" {
  command = plan

  assert {
    condition = (
      azurerm_resource_group.share.name == "test-hub-share" &&
      azurerm_container_app.reader[0].resource_group_name == azurerm_resource_group.share.name &&
      azurerm_container_app.reader[0].container_app_environment_id == azurerm_container_app_environment.share.id &&
      azurerm_container_app_environment.share.infrastructure_subnet_id == null &&
      length(azurerm_container_app.reader[0].ingress) == 0 &&
      length(azurerm_container_app_custom_domain.reader) == 0 &&
      length(azurerm_container_app.reader[0].secret) == 0 &&
      length(azurerm_role_assignment.writer) == 0
    )
    error_message = "A disabled reader runs in its own environment without a subnet, ingress, custom domain or secrets, and Hub gets no export grant without a writer."
  }

  assert {
    condition = (
      one(azurerm_container_app.reader[0].template[0].container).name == "reader" &&
      one(azurerm_container_app.reader[0].template[0].container).image == var.image &&
      one(azurerm_container_app.reader[0].template[0].container).command == tolist(["node", "dist/server/scripts/start-public-share-reader/index.js"]) &&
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
      }
    )
    error_message = "A disabled reader runs the real public share reader with its own settings, so the wizard can wait for it before opening ingress."
  }

  assert {
    condition = (
      output.share.generated_origin == "https://test-hub-share.calm-1234.eastus2.azurecontainerapps.io" &&
      output.share.generated_hostname == "test-hub-share.calm-1234.eastus2.azurecontainerapps.io" &&
      output.share.custom_origin == null
    )
    error_message = "A disabled reader reports its generated origin and hostname, so the wizard can print DNS records and give Hub the origin before ingress opens."
  }

  assert {
    condition = (
      azurerm_container_app_environment.share.log_analytics_workspace_id == "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/test-hub-rg/providers/Microsoft.OperationalInsights/workspaces/test-hub-logs" &&
      one(azurerm_container_app.reader[0].registry).server == var.registry_server &&
      one(azurerm_container_app.reader[0].registry).identity == azurerm_user_assigned_identity.reader.id &&
      azurerm_role_assignment.image_pull[0].scope == var.acr_id &&
      azurerm_role_assignment.image_pull[0].role_definition_name == "AcrPull" &&
      azurerm_role_assignment.image_pull[0].principal_id == azurerm_user_assigned_identity.reader.principal_id
    )
    error_message = "The reader reuses Hub's registry and Log Analytics workspace with its own identity."
  }

  assert {
    condition = (
      azurerm_storage_account.exports.name == "testhubpub" &&
      azurerm_storage_account.exports.resource_group_name == azurerm_resource_group.share.name &&
      !azurerm_storage_account.exports.shared_access_key_enabled &&
      !azurerm_storage_account.exports.allow_nested_items_to_be_public &&
      azurerm_storage_account.exports.default_to_oauth_authentication &&
      azurerm_storage_account.exports.https_traffic_only_enabled &&
      azurerm_storage_account.exports.min_tls_version == "TLS1_2" &&
      azurerm_storage_container.exports.name == "public-share-exports" &&
      azurerm_storage_container.exports.storage_account_id == azurerm_storage_account.exports.id &&
      azurerm_storage_container.exports.container_access_type == "private"
    )
    error_message = "Exports live in a separate private storage account and container with shared keys and anonymous access off."
  }

  assert {
    condition = (
      azurerm_role_assignment.reader_exports[0].scope == "${azurerm_storage_account.exports.id}/blobServices/default/containers/public-share-exports" &&
      azurerm_role_assignment.reader_exports[0].role_definition_name == "Storage Blob Data Reader" &&
      azurerm_role_assignment.reader_exports[0].principal_id == azurerm_user_assigned_identity.reader.principal_id &&
      azurerm_role_assignment.reader_exports[0].condition_version == "2.0" &&
      # The wizard compares this exact text with Azure before accepting a grant.
      azurerm_role_assignment.reader_exports[0].condition == "(\n  (\n    !(ActionMatches{'Microsoft.Storage/storageAccounts/blobServices/containers/blobs/read'} AND SubOperationMatches{'Blob.List'})\n  )\n)"
    )
    error_message = "The reader may only read exact objects in the export container, without listing."
  }
}

run "reject_a_mutable_reader_image" {
  command = plan

  variables {
    image = "testhubregistry.azurecr.io/replica-hub:latest"
  }

  expect_failures = [var.image]
}

run "reject_a_generated_custom_hostname" {
  command = plan

  variables {
    custom_hostname = "share.other-5678.eastus2.azurecontainerapps.io"
  }

  expect_failures = [var.custom_hostname]
}

run "reject_the_generated_apex_as_a_custom_hostname" {
  command = plan

  variables {
    custom_hostname = "azurecontainerapps.io"
  }

  expect_failures = [var.custom_hostname]
}

run "reject_binding_a_hostname_to_a_disabled_reader" {
  command = plan

  variables {
    custom_hostname      = "share.example.net"
    bind_custom_hostname = true
  }

  expect_failures = [azurerm_container_app.reader]
}
