# Another authorized operator can run Terraform without replacing the original deployment grant.
mock_provider "azurerm" {
  mock_data "azurerm_client_config" {
    defaults = {
      object_id = "00000000-0000-0000-0000-000000000005"
    }
  }
  mock_resource "azurerm_resource_group" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/test-hub"
    }
  }
  mock_resource "azurerm_storage_account" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/test-hub/providers/Microsoft.Storage/storageAccounts/testhub"
    }
  }
}

variables {
  subscription_id                 = "00000000-0000-0000-0000-000000000000"
  name                            = "test-hub"
  owner                           = "test-team"
  location                        = "eastus2"
  image                           = "example.azurecr.io/hub@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  postgres_admin_password         = "NotARealPassword-12345"
  grant_deployment_storage_access = true
  runtime_database_secret = {
    key_vault_id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/secrets/providers/Microsoft.KeyVault/vaults/database"
    secret_id    = "https://database.vault.azure.net/secrets/runtime-database/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  }
  setup_database_secret = {
    key_vault_id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/secrets/providers/Microsoft.KeyVault/vaults/database"
    secret_id    = "https://database.vault.azure.net/secrets/setup-database/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  }
}

run "first_operator_grants_installation_storage" {
  command = apply

  plan_options {
    target = [azurerm_role_assignment.deployment_storage]
  }
}

run "another_operator_keeps_the_installation_storage_grant" {
  command = plan

  plan_options {
    target = [azurerm_role_assignment.deployment_storage]
  }

  override_data {
    target = data.azurerm_client_config.deployment[0]
    values = {
      object_id = "00000000-0000-0000-0000-000000000007"
    }
  }

  assert {
    condition     = azurerm_role_assignment.deployment_storage[0].principal_id == "00000000-0000-0000-0000-000000000005"
    error_message = "A different signed-in operator must not replace the installation storage grant."
  }
}
