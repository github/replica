"""Deletion conformance for provider-neutral runtime storage connectors."""

from __future__ import annotations

import shutil
import time
import unittest

from replica_brand_check.connectors import (
    Cancellation,
    ConnectorError,
    OperationContext,
    RuntimeOwner,
    RuntimeScope,
)
from replica_brand_check.local_connectors import create_local_connector_bundle
from replica_brand_check.runtime import FixtureBackend
from tests.support import make_task, write_taskset


class ConnectorDeletionConformanceTest(unittest.TestCase):
    def setUp(self):
        self.taskset_dir = write_taskset(
            self,
            [
                make_task(1, answer=True),
                make_task(2, split="test", answer=True),
            ],
        )
        self.state_dir = self.taskset_dir.parent / f"{self.taskset_dir.name}-state"
        self.addCleanup(shutil.rmtree, self.state_dir, True)
        self.scope = RuntimeScope("tenant-one", "github/example")
        self.bundle = create_local_connector_bundle(
            self.state_dir,
            self.taskset_dir,
            {"fixture": FixtureBackend()},
            scope=self.scope,
        )
        self.addCleanup(self.bundle.close)

    def test_deletion_receipt_compare_and_swap_survives_restart(self):
        request_record = {
            "schemaVersion": "replica.runtime-deletion/v1",
            "id": "deletion_contract",
            "scope": {"tenantId": "tenant-one", "repository": "github/example"},
            "selectors": {"exportId": "export_contract"},
            "requestedBy": "privacy-operator",
            "reason": "consent withdrawn",
            "retention": None,
        }
        created = self.bundle.connectors.privacy.create_deletion(
            request_record,
            self._context("create-deletion", key="stable-deletion"),
        )
        retried = self.bundle.connectors.privacy.create_deletion(
            request_record,
            self._context("create-deletion-retry", key="stable-deletion"),
        )
        self.assertEqual(retried, created)
        other_request = {
            **request_record,
            "selectors": {"grantId": "grant_other"},
            "reason": "another withdrawal",
        }
        self.bundle.connectors.privacy.create_deletion(
            other_request,
            self._context("create-other-deletion", key="other-deletion"),
        )
        with self.assertRaises(ConnectorError) as reused:
            self.bundle.connectors.privacy.create_deletion(
                other_request,
                self._context("reuse-stable-deletion", key="stable-deletion"),
            )
        self.assertEqual(reused.exception.code, "idempotency_conflict")
        completed_record = dict(
            created,
            state="completed",
            revokedAt="2026-11-19T00:00:01Z",
            completedAt="2026-11-19T00:00:02Z",
            pendingItems=[],
        )
        completed = self.bundle.connectors.privacy.update_deletion(
            created["id"],
            completed_record,
            expected_version=created["version"],
            context=self._context("complete-deletion"),
        )
        with self.assertRaises(ConnectorError) as stale:
            self.bundle.connectors.privacy.update_deletion(
                created["id"],
                dict(completed_record, reason="changed"),
                expected_version=created["version"],
                context=self._context("stale-deletion-update"),
            )
        self.assertEqual(stale.exception.category, "conflict")
        self.bundle.close()

        reopened = create_local_connector_bundle(
            self.state_dir,
            self.taskset_dir,
            {"fixture": FixtureBackend()},
            scope=self.scope,
        )
        self.addCleanup(reopened.close)
        self.assertEqual(
            reopened.connectors.privacy.get_deletion(
                created["id"],
                self._context("read-deletion-after-restart"),
            ),
            completed,
        )
        self.assertIn(
            completed,
            reopened.connectors.privacy.list_deletions(
                ("completed",),
                self._context("list-deletions-after-restart"),
            ),
        )

    def _context(self, operation_id, *, key=None, scope=None):
        return OperationContext(
            operation_id=operation_id,
            idempotency_key=key or operation_id,
            scope=scope or self.scope,
            owner=RuntimeOwner("worker", "deletion-conformance"),
            deadline=time.monotonic() + 5,
            cancellation=Cancellation(),
        )


if __name__ == "__main__":
    unittest.main()
