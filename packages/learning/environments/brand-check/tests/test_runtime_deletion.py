"""Privacy disclosure and deletion behavior for the customer-operated runtime."""

from __future__ import annotations

import base64
import json
import shutil
import threading
import time
import unittest
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock
from urllib import error, parse, request

from replica_brand_check import local_connectors
from replica_brand_check.connectors import (
    Cancellation,
    ConnectorError,
    RuntimeOwner,
    RuntimeScope,
)
from replica_brand_check.runtime import FixtureBackend, LocalRuntime, RuntimeFailure
from replica_brand_check.runtime_server import RuntimeHTTPServer
from replica_brand_check.taskset import TasksetError
from tests.support import (
    PNG,
    RULE,
    make_task,
    taskset_bundle,
    taskset_upload,
    write_taskset,
)

TOKEN = "runtime-deletion-test-token-0123456789"
EXPORT_ID = "export_privacy_contract"
GRANT_ID = "grant_training_contract"
REVIEW_DIGEST = "sha256:" + "1" * 64
RAW_EVIDENCE_DIGEST = "sha256:" + "2" * 64
EVIDENCE_DIGEST = "sha256:" + __import__("hashlib").sha256(
    json.dumps(
        [RAW_EVIDENCE_DIGEST],
        sort_keys=True,
        separators=(",", ":"),
    ).encode()
).hexdigest()


class BlockingBackend(FixtureBackend):
    """Keep a training job active until deletion has a chance to revoke it."""

    def __init__(self, started: Path, release: Path):
        self.started = started
        self.release = release

    def train(self, *args, **kwargs):
        self.started.write_text("started", encoding="utf-8")
        deadline = time.monotonic() + 5
        while not self.release.exists() and time.monotonic() < deadline:
            time.sleep(0.01)
        if not self.release.exists():
            raise AssertionError("blocking backend was not released")
        return super().train(*args, **kwargs)


class BlockingInferenceBackend(FixtureBackend):
    """Keep inference active until deletion cancels its worker."""

    def __init__(self, started: Path, release: Path):
        self.started = started
        self.release = release

    def predict(self, *args, **kwargs):
        self.started.write_text("started", encoding="utf-8")
        deadline = time.monotonic() + 5
        while not self.release.exists() and time.monotonic() < deadline:
            time.sleep(0.01)
        return super().predict(*args, **kwargs)


class CountingBlockingInferenceBackend(BlockingInferenceBackend):
    """Record backend executions while concurrent retries share one result."""

    max_concurrent_inference = 1

    def __init__(self, started: Path, release: Path, calls: Path):
        super().__init__(started, release)
        self.calls = calls

    def predict(self, *args, **kwargs):
        with self.calls.open("a", encoding="utf-8") as handle:
            handle.write("predict\n")
        return super().predict(*args, **kwargs)


class InvalidInferenceResultBackend(FixtureBackend):
    """Persist a result that runtime response validation must reject."""

    def predict(self, *args, **kwargs):
        del args, kwargs
        return {RULE: {"probabilities": {"yes": 2, "no": -1}}}


class FailOnceInferenceBackend(FixtureBackend):
    """Return one invalid result before succeeding on the same retry key."""

    def __init__(self, failed: Path):
        self.failed = failed

    def predict(self, *args, **kwargs):
        if not self.failed.exists():
            self.failed.write_text("failed", encoding="utf-8")
            return {RULE: {"probabilities": {"yes": 2, "no": -1}}}
        return super().predict(*args, **kwargs)


class LegacyNamedFixtureBackend(FixtureBackend):
    name = "legacy-fixture"


class FailingObservability:
    def record(self, usage, context):
        del usage, context
        raise ConnectorError(
            "usage_unavailable",
            "Usage storage is unavailable.",
            category="unavailable",
            retryable=True,
        )


class RuntimeDeletionTest(unittest.TestCase):
    def setUp(self):
        self.taskset_dir = write_taskset(
            self,
            [
                make_task(1, answer=True),
                make_task(2, answer=False),
                make_task(3, split="test", answer=True),
            ],
        )
        manifest_path = self.taskset_dir / "taskset.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest.update(
            {
                "exportId": EXPORT_ID,
                "provenance": {
                    "exportDigest": "sha256:" + "4" * 64,
                    "grantIds": [GRANT_ID],
                    "purposes": ["training", "evaluation"],
                    "reviewDigests": [REVIEW_DIGEST],
                    "evidenceDigests": [RAW_EVIDENCE_DIGEST],
                    "evidenceDigest": EVIDENCE_DIGEST,
                },
                "retention": {
                    "mode": "delete_on_withdrawal",
                    "expiresAt": "2026-12-19T00:00:00Z",
                },
            }
        )
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        self.state_dir = self.taskset_dir.parent / f"{self.taskset_dir.name}-state"
        self.addCleanup(shutil.rmtree, self.state_dir, True)

    def test_disclosure_api_requires_auth_and_exact_scoped_bounded_filters(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-for-disclosure",
        )
        _server, _thread, base_url = self._serve(runtime)
        query = parse.urlencode(
            {
                "exportId": EXPORT_ID,
                "grantId": GRANT_ID,
                "evidenceDigest": EVIDENCE_DIGEST,
                "tasksetDigest": finished["tasksetDigest"],
                "limit": 1,
            }
        )
        url = f"{base_url}/v1/runtime-copies?{query}"

        with self.assertRaises(error.HTTPError) as unauthorized:
            request.urlopen(url)
        self.assertEqual(unauthorized.exception.code, 401)
        unauthorized.exception.close()

        first = self._http_json(
            request.Request(url, headers={"Authorization": f"Bearer {TOKEN}"})
        )
        second = self._http_json(
            request.Request(
                f"{url}&cursor={parse.quote(first['nextCursor'])}",
                headers={"Authorization": f"Bearer {TOKEN}"},
            )
        )

        self.assertEqual(len(first["items"]), 1)
        self.assertTrue(second["items"])
        self.assertNotEqual(first["items"][0]["id"], second["items"][0]["id"])
        for item in first["items"] + second["items"]:
            self.assertEqual(
                item["scope"],
                {"tenantId": "tenant-one", "repository": "github/example"},
            )
            self.assertEqual(item["sourceTrainingExportId"], EXPORT_ID)
            self.assertIn(GRANT_ID, item["permittingGrantIds"])
            self.assertIn("training", item["permittedPurposes"])
            self.assertEqual(item["evidenceDigest"], EVIDENCE_DIGEST)
            self.assertEqual(item["reviewDigest"], REVIEW_DIGEST)
            self.assertEqual(item["tasksetDigest"], finished["tasksetDigest"])
            self.assertTrue(item["runtimeCopyId"])
            self.assertTrue(item["storage"]["connector"])
            self.assertTrue(item["storage"]["reference"])
            self.assertTrue(item["createdAt"])
            self.assertIn("useState", item)
            self.assertIn("promotionState", item)
            self.assertIn("retention", item)
            self._assert_content_free(item)

        no_match = self._http_json(
            request.Request(
                f"{base_url}/v1/runtime-copies?"
                + parse.urlencode({"exportId": EXPORT_ID + "-other"}),
                headers={"Authorization": f"Bearer {TOKEN}"},
            )
        )
        self.assertEqual(no_match["items"], [])
        status, body = self._http_error(
            request.Request(
                f"{base_url}/v1/runtime-copies?"
                + parse.urlencode(
                    {
                        "exportId": EXPORT_ID,
                        "limit": 1000000,
                    }
                ),
                headers={"Authorization": f"Bearer {TOKEN}"},
            )
        )
        self.assertEqual(status, 400)
        self.assertEqual(body["error"]["code"], "pagination_invalid")

    def test_full_lifecycle_deletion_revokes_use_and_writes_private_receipt(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-before-deletion",
        )
        self.assertEqual(
            runtime.evaluate(self._evaluation())["candidateId"],
            finished["candidateId"],
        )

        _server, _thread, base_url = self._serve(runtime)
        deletion_url = f"{base_url}/v1/deletions"
        deletion_body = json.dumps(
            {
                "selectors": {"exportId": EXPORT_ID},
                "requestedBy": "privacy-operator",
                "reason": "training consent withdrawn",
            }
        ).encode()
        status, unauthorized = self._http_error(
            request.Request(
                deletion_url,
                data=deletion_body,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
        )
        self.assertEqual(status, 401)
        self.assertEqual(unauthorized["error"]["code"], "unauthorized")
        requested = self._http_json(
            request.Request(
                deletion_url,
                data=deletion_body,
                headers={
                    "Authorization": f"Bearer {TOKEN}",
                    "Content-Type": "application/json",
                    "Idempotency-Key": "delete-export",
                },
                method="POST",
            )
        )
        receipt = self._wait_for_deletion(runtime, requested["id"])

        self.assertEqual(receipt["state"], "completed")
        self.assertTrue(receipt["revokedAt"])
        self.assertTrue(receipt["completedAt"])
        self.assertEqual(receipt["selectors"], {"exportId": EXPORT_ID})
        self.assertTrue(receipt["items"])
        self.assertTrue(
            all(item["state"] in {"deleted", "retained"} for item in receipt["items"])
        )
        for item in receipt["items"]:
            if item["state"] == "retained":
                self.assertTrue(item["retention"]["reason"])
                self.assertTrue(item["retention"]["authority"])
                self.assertTrue(item["retention"]["expiresAt"])
        self._assert_content_free(receipt)
        telemetry = [
            {
                "kind": record.kind,
                "quantity": record.quantity,
                "unit": record.unit,
                "metadata": dict(record.metadata),
            }
            for record in runtime.local_connectors.observability.records()
        ]
        self._assert_content_free(telemetry)

        with self.assertRaises(RuntimeFailure) as not_ready:
            runtime.ready()
        self.assertEqual(not_ready.exception.code, "deletion_revoked")
        with self.assertRaises(RuntimeFailure) as inference:
            runtime.evaluate(self._evaluation())
        self.assertEqual(inference.exception.code, "deletion_revoked")
        with self.assertRaises(RuntimeFailure) as promotion:
            runtime.promote(
                finished["candidateId"],
                promoted_by="privacy-operator",
                expected_generation=1,
                idempotency_key="promote-after-deletion",
            )
        self.assertEqual(promotion.exception.code, "deletion_revoked")

    def test_explicit_retention_keeps_bytes_but_revokes_every_use(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-before-retention",
        )
        receipt = runtime.request_deletion(
            {"exportId": EXPORT_ID},
            requested_by="privacy-operator",
            reason="legal hold",
            retention={
                "mode": "retain",
                "legalReason": "A documented litigation hold applies.",
                "expiresAt": "2027-01-01T00:00:00Z",
            },
            idempotency_key="retain-export",
        )

        self.assertEqual(receipt["state"], "completed")
        self.assertTrue(receipt["items"])
        self.assertTrue(all(item["state"] == "retained" for item in receipt["items"]))
        self.assertTrue((self.state_dir / "candidates" / finished["candidateId"]).is_dir())
        self.assertTrue(any((self.state_dir / "tasksets").iterdir()))
        for operation in (
            lambda: runtime.submit(
                backend="fixture",
                max_updates=1,
                max_seconds=5,
                max_credits=1,
            ),
            lambda: runtime.promote(
                finished["candidateId"],
                promoted_by="privacy-operator",
                expected_generation=1,
                idempotency_key="promote-retained",
            ),
            lambda: runtime.evaluate(self._evaluation()),
        ):
            with self.assertRaises(RuntimeFailure) as blocked:
                operation()
            self.assertEqual(blocked.exception.code, "deletion_revoked")

    def test_already_expired_retention_does_not_keep_newly_selected_bytes(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(runtime.close)
        runtime.register_taskset(
            digest,
            upload,
            idempotency_key="upload-before-expired-request",
        )

        receipt = runtime.request_deletion(
            {"tasksetDigest": f"sha256:{digest}"},
            requested_by="privacy-operator",
            reason="expired hold must not retain data",
            retention={
                "mode": "retain",
                "legalReason": "The temporary hold has ended.",
                "expiresAt": "2026-01-01T00:00:00Z",
            },
            idempotency_key="already-expired-retention",
        )

        self.assertEqual(receipt["state"], "completed")
        self.assertTrue(receipt["items"])
        self.assertTrue(all(item["state"] == "deleted" for item in receipt["items"]))
        self.assertFalse((self.state_dir / "tasksets" / digest).exists())

    def test_completed_receipt_poll_deletes_bytes_after_retention_expires(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(runtime.close)
        runtime.register_taskset(
            digest,
            upload,
            idempotency_key="upload-before-short-retention",
        )
        expires_at = (
            datetime.now(timezone.utc) + timedelta(milliseconds=100)
        ).isoformat().replace("+00:00", "Z")
        retained = runtime.request_deletion(
            {"tasksetDigest": f"sha256:{digest}"},
            requested_by="privacy-operator",
            reason="short retention window",
            retention={
                "mode": "retain",
                "legalReason": "A short-lived hold applies.",
                "expiresAt": expires_at,
            },
            idempotency_key="short-retention",
        )
        self.assertEqual(retained["state"], "completed")
        self.assertTrue((self.state_dir / "tasksets" / digest).is_dir())
        time.sleep(0.2)

        expired = runtime.deletion(retained["id"])

        self.assertEqual(expired["state"], "completed")
        self.assertTrue(expired["items"])
        self.assertTrue(all(item["state"] == "deleted" for item in expired["items"]))
        self.assertFalse((self.state_dir / "tasksets" / digest).exists())

    def test_restart_honors_unexpired_retention_on_revoking_receipt(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        runtime.register_taskset(
            digest,
            upload,
            idempotency_key="upload-before-retained-recovery",
        )
        context = runtime._operation_context(
            "persist-revoking-retention",
            max_seconds=30,
            owner=RuntimeOwner("human", "privacy-operator"),
            idempotency_key="persist-revoking-retention",
        )
        receipt = runtime.connectors.privacy.create_deletion(
            {
                "selectors": {"tasksetDigest": f"sha256:{digest}"},
                "requestedBy": "privacy-operator",
                "reason": "active legal hold",
                "retention": {
                    "mode": "retain",
                    "legalReason": "A documented litigation hold applies.",
                    "expiresAt": (
                        datetime.now(timezone.utc) + timedelta(days=3650)
                    )
                    .isoformat()
                    .replace("+00:00", "Z"),
                },
            },
            context,
        )
        self.assertEqual(receipt["state"], "revoking")
        runtime.close()

        reopened = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(reopened.close)
        recovered = reopened.deletion(receipt["id"])

        self.assertEqual(recovered["state"], "completed")
        self.assertTrue(recovered["items"])
        self.assertTrue(
            all(item["state"] == "retained" for item in recovered["items"])
        )
        self.assertTrue((self.state_dir / "tasksets" / digest).is_dir())
        disclosed = reopened.disclose({"tasksetDigest": f"sha256:{digest}"})
        self.assertTrue(disclosed["items"])
        self.assertTrue(
            all(item["useState"] == "retained" for item in disclosed["items"])
        )

    def test_rejects_malformed_retention_requests(self):
        runtime = self._runtime()
        for retention in (
            {"mode": "retain"},
            {"mode": "retain", "legalReason": "hold", "retainUntil": "2027-01-01"},
            {"mode": "retain", "legalReason": "hold", "expiresAt": "not-a-date"},
            {"mode": "delete_on_withdrawal", "legalReason": "hold"},
        ):
            with self.subTest(retention=retention):
                with self.assertRaises(RuntimeFailure) as invalid:
                    runtime.request_deletion(
                        {"exportId": EXPORT_ID},
                        requested_by="privacy-operator",
                        reason="invalid retention",
                        retention=retention,
                        idempotency_key="invalid-" + str(len(str(retention))),
                    )
                self.assertEqual(invalid.exception.code, "invalid_input")

    def test_manifest_retention_policy_is_rejected_explicitly(self):
        manifest_path = self.taskset_dir / "taskset.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["retention"]["policy"] = manifest["retention"].pop("mode")
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

        with self.assertRaises(RuntimeFailure) as invalid:
            LocalRuntime(
                self.state_dir,
                self.taskset_dir,
                backends={"fixture": FixtureBackend()},
                environment="test",
                scope=RuntimeScope("tenant-one", "github/example"),
            )

        self.assertEqual(invalid.exception.code, "invalid_input")

    def test_refuses_missing_provenance_and_non_training_permission(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(runtime.close)
        missing = json.loads(json.dumps(upload))
        missing["manifest"]["provenance"].pop("grantIds")
        with self.assertRaises(RuntimeFailure) as invalid:
            runtime.register_taskset(
                digest,
                missing,
                idempotency_key="missing-provenance",
            )
        self.assertEqual(invalid.exception.code, "taskset_provenance_invalid")

        evaluation_only = json.loads(json.dumps(upload))
        evaluation_only["manifest"]["provenance"]["purposes"] = ["evaluation"]
        directory = self._control("evaluation-only")
        directory.mkdir()
        (directory / "images").mkdir()
        (directory / "taskset.json").write_text(
            json.dumps(evaluation_only["manifest"]),
            encoding="utf-8",
        )
        (directory / "tasks.jsonl").write_text(
            "".join(json.dumps(task) + "\n" for task in evaluation_only["tasks"]),
            encoding="utf-8",
        )
        for image in evaluation_only["images"]:
            destination = directory / image["path"]
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(base64.b64decode(image["dataBase64"]))
        evaluation_digest, evaluation_upload = taskset_upload(directory)
        runtime.register_taskset(
            evaluation_digest,
            evaluation_upload,
            idempotency_key="evaluation-only-upload",
        )
        with self.assertRaises(RuntimeFailure) as forbidden:
            runtime.submit(
                backend="fixture",
                max_updates=1,
                max_seconds=5,
                max_credits=1,
                taskset_digest=f"sha256:{evaluation_digest}",
            )
        self.assertEqual(forbidden.exception.code, "training_not_permitted")

    def test_deletion_removes_inference_retry_results_and_cached_taskset(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(runtime.close)
        runtime.register_taskset(digest, upload, idempotency_key="upload-for-cache-deletion")
        finished = self._wait_for_job(
            runtime,
            runtime.submit(
                backend="fixture",
                max_updates=8,
                max_seconds=5,
                max_credits=8,
                taskset_digest=f"sha256:{digest}",
            )["id"],
        )
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-before-retry-deletion",
        )
        runtime.evaluate(self._evaluation(), idempotency_key="durable-inference")
        inference_path = runtime.inference_connectors["fixture"].idempotency / (
            __import__("hashlib").sha256(b"durable-inference").hexdigest()
        )
        self.assertTrue(inference_path.is_file())
        self.assertTrue(runtime._tasksets)

        receipt = runtime.request_deletion(
            {"exportId": EXPORT_ID},
            requested_by="privacy-operator",
            reason="delete retry result",
            idempotency_key="delete-retry-result",
        )

        self.assertEqual(receipt["state"], "completed")
        self.assertFalse(inference_path.exists())
        self.assertEqual(runtime._tasksets, {})
        self.assertEqual(runtime._verified_taskset_directories, {})

    def test_unkeyed_inference_is_inventoried_and_deleted(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-unkeyed-inference",
        )
        runtime.evaluate(self._evaluation())
        disclosed = runtime.disclose({"exportId": EXPORT_ID})
        retry = next(item for item in disclosed["items"] if item["kind"] == "inference")
        self.assertTrue(retry["storage"]["reference"].startswith("inference:"))

        receipt = runtime.request_deletion(
            {"exportId": EXPORT_ID},
            requested_by="privacy-operator",
            reason="delete unkeyed inference",
            idempotency_key="delete-unkeyed-inference",
        )

        self.assertEqual(receipt["state"], "completed")
        self.assertFalse(
            any(
                path.is_file()
                for path in (self.state_dir / "inference" / ".idempotency").rglob("*")
            )
        )

    def test_retention_offsets_are_normalized_to_utc(self):
        runtime = self._runtime()
        receipt = runtime.request_deletion(
            {"exportId": "export-no-copies"},
            requested_by="privacy-operator",
            reason="normalize retention",
            retention={
                "mode": "retain",
                "legalReason": "A documented hold applies.",
                "expiresAt": "2027-01-01T02:00:00+02:00",
            },
            idempotency_key="normalize-retention",
        )
        self.assertEqual(
            receipt["retention"]["expiresAt"],
            "2027-01-01T00:00:00.000000Z",
        )

    def test_restart_backfills_existing_tasksets_candidates_and_reports(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-before-backfill",
        )
        runtime.close()
        shutil.rmtree(self.state_dir / "privacy")

        reopened = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(reopened.close)
        disclosed = reopened.disclose({"exportId": EXPORT_ID})

        self.assertEqual(
            {item["kind"] for item in disclosed["items"]},
            {"taskset", "candidate", "report"},
        )
        self.assertEqual(
            reopened.evaluate(self._evaluation())["candidateId"],
            finished["candidateId"],
        )

    def test_restart_reconciles_registering_candidate_copies_before_promotion(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        copies = runtime.disclose({"exportId": EXPORT_ID})["items"]
        candidate_copies = [
            item for item in copies if item["kind"] in {"candidate", "report"}
        ]
        for item in candidate_copies:
            self._force_copy_state(item["id"], "registering")

        with self.assertRaises(RuntimeFailure) as blocked:
            runtime.promote(
                finished["candidateId"],
                promoted_by="privacy-operator",
                expected_generation=0,
                idempotency_key="promotion-before-reconciliation",
            )
        self.assertEqual(blocked.exception.code, "candidate_not_found")
        runtime.close()

        reopened = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={"fixture": FixtureBackend()},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(reopened.close)
        reconciled = reopened.disclose({"exportId": EXPORT_ID})["items"]
        self.assertEqual(
            {
                item["kind"]: item["useState"]
                for item in reconciled
                if item["kind"] in {"candidate", "report"}
            },
            {"candidate": "active", "report": "active"},
        )
        promoted = reopened.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promotion-after-reconciliation",
        )
        self.assertEqual(promoted["candidateId"], finished["candidateId"])

    def test_restart_reconciles_registering_taskset_copy_by_committed_bytes(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        runtime.register_taskset(
            digest,
            upload,
            idempotency_key="register-taskset-before-restart",
        )
        taskset_copy = runtime.disclose(
            {"tasksetDigest": f"sha256:{digest}"}
        )["items"][0]
        self._force_copy_state(taskset_copy["id"], "registering")
        runtime.close()

        committed = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        reconciled = committed.disclose(
            {"tasksetDigest": f"sha256:{digest}"}
        )["items"][0]
        self.assertEqual(reconciled["useState"], "active")
        committed.close()

        self._force_copy_state(taskset_copy["id"], "registering")
        shutil.rmtree(self.state_dir / "tasksets" / digest)
        abandoned = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(abandoned.close)
        reconciled = abandoned.disclose(
            {"tasksetDigest": f"sha256:{digest}"}
        )["items"][0]
        self.assertEqual(reconciled["useState"], "deleted")

    def test_restart_activates_registering_inference_copy_with_result_bytes(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-before-inference-reconciliation",
        )
        runtime.evaluate(
            self._evaluation(),
            idempotency_key="persisted-registering-inference",
        )
        retry = next(
            item
            for item in runtime.disclose({"exportId": EXPORT_ID})["items"]
            if item["kind"] == "inference"
        )
        self._force_copy_state(retry["id"], "registering")
        runtime.close()

        reopened = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={"fixture": FixtureBackend()},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(reopened.close)
        reconciled = next(
            item
            for item in reopened.disclose({"exportId": EXPORT_ID})["items"]
            if item["id"] == retry["id"]
        )

        self.assertEqual(reconciled["useState"], "active")

    def test_restart_deletes_registering_inference_copy_without_result_bytes(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-before-missing-inference-reconciliation",
        )
        runtime.evaluate(
            self._evaluation(),
            idempotency_key="missing-registering-inference",
        )
        retry = next(
            item
            for item in runtime.disclose({"exportId": EXPORT_ID})["items"]
            if item["kind"] == "inference"
        )
        context = runtime._operation_context(
            "remove-registering-inference-result",
            max_seconds=30,
            owner=RuntimeOwner("service", "test"),
        )
        self._force_copy_state(retry["id"], "registering")
        runtime.inference_connectors["fixture"].delete(
            retry["storage"]["reference"],
            context,
        )
        runtime.close()

        reopened = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={"fixture": FixtureBackend()},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(reopened.close)
        reconciled = next(
            item
            for item in reopened.disclose({"exportId": EXPORT_ID})["items"]
            if item["id"] == retry["id"]
        )

        self.assertEqual(reconciled["useState"], "deleted")

    def test_restart_removes_legacy_inference_retries_without_provenance(self):
        runtime = self._runtime()
        runtime.close()
        legacy = self.state_dir / "inference" / ".idempotency" / ("a" * 64)
        legacy.write_text(
            json.dumps(
                {
                    "requestDigest": "sha256:" + "1" * 64,
                    "result": {RULE: {"probabilities": {"yes": 1, "no": 0}}},
                }
            ),
            encoding="utf-8",
        )

        reopened = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(reopened.close)
        self.assertFalse(legacy.exists())

    def test_backend_alias_migrates_legacy_inference_copy_before_deletion(self):
        configured_backend = "configured-fixture"
        runtime = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={configured_backend: LegacyNamedFixtureBackend()},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        finished = self._train(runtime, backend=configured_backend)
        candidate = next(
            item
            for item in runtime.disclose({"exportId": EXPORT_ID})["items"]
            if item["kind"] == "candidate"
        )
        retry_digest = __import__("hashlib").sha256(b"legacy-alias-retry").hexdigest()
        legacy_reference = f"inference:legacy-fixture:{retry_digest}"
        current_reference = f"inference:{configured_backend}:{retry_digest}"
        legacy_result = (
            self.state_dir / "inference" / ".idempotency" / retry_digest
        )
        legacy_result.write_text(
            json.dumps(
                {
                    "backend": "legacy-fixture",
                    "requestDigest": "sha256:" + "3" * 64,
                    "candidateId": finished["candidateId"],
                    "createdAt": "2026-11-30T00:00:00Z",
                    "result": {"answers": {}},
                }
            ),
            encoding="utf-8",
        )
        legacy_copy_id = "copy_" + __import__("hashlib").sha256(
            f"inference\0{legacy_reference}".encode()
        ).hexdigest()[:32]
        context = runtime._operation_context(
            "legacy-alias-copy",
            max_seconds=30,
            owner=RuntimeOwner("service", "test"),
        )
        runtime.connectors.privacy.put_copy(
            {
                **candidate,
                "id": legacy_copy_id,
                "kind": "inference",
                "runtimeCopyId": legacy_reference,
                "storage": {
                    "connector": "legacy-fixture",
                    "reference": legacy_reference,
                },
                "promotionState": "not_applicable",
                "retention": {"mode": "delete_on_withdrawal"},
                "parentRuntimeCopyIds": [candidate["id"]],
            },
            context,
        )
        runtime.close()

        reopened = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={configured_backend: LegacyNamedFixtureBackend()},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(reopened.close)
        disclosed = reopened.disclose({"exportId": EXPORT_ID})["items"]
        copies_by_reference = {
            item["runtimeCopyId"]: item
            for item in disclosed
            if item["kind"] == "inference"
        }

        self.assertIn(legacy_reference, copies_by_reference)
        self.assertIn(current_reference, copies_by_reference)
        self.assertEqual(copies_by_reference[legacy_reference]["useState"], "deleted")
        self.assertEqual(copies_by_reference[current_reference]["useState"], "active")
        receipt = reopened.request_deletion(
            {"exportId": EXPORT_ID},
            requested_by="privacy-operator",
            reason="withdraw migrated alias result",
            idempotency_key="delete-migrated-alias-result",
        )
        self.assertEqual(receipt["state"], "completed")
        self.assertFalse(
            (
                reopened.inference_connectors[configured_backend].idempotency
                / retry_digest
            ).exists()
        )

    def test_legacy_inference_migration_mapping_survives_inventory_failure(self):
        configured_backend = "configured-fixture"
        runtime = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={configured_backend: LegacyNamedFixtureBackend()},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        finished = self._train(runtime, backend=configured_backend)
        candidate = next(
            item
            for item in runtime.disclose({"exportId": EXPORT_ID})["items"]
            if item["kind"] == "candidate"
        )
        retry_digest = __import__("hashlib").sha256(
            b"legacy-migration-crash"
        ).hexdigest()
        legacy_reference = f"inference:legacy-fixture:{retry_digest}"
        current_reference = f"inference:{configured_backend}:{retry_digest}"
        legacy_result = (
            self.state_dir / "inference" / ".idempotency" / retry_digest
        )
        legacy_result.write_text(
            json.dumps(
                {
                    "backend": "legacy-fixture",
                    "requestDigest": "sha256:" + "3" * 64,
                    "candidateId": finished["candidateId"],
                    "createdAt": "2026-11-30T00:00:00Z",
                    "result": {"answers": {}},
                }
            ),
            encoding="utf-8",
        )
        legacy_copy_id = "copy_" + __import__("hashlib").sha256(
            f"inference\0{legacy_reference}".encode()
        ).hexdigest()[:32]
        context = runtime._operation_context(
            "legacy-migration-crash-copy",
            max_seconds=30,
            owner=RuntimeOwner("service", "test"),
        )
        runtime.connectors.privacy.put_copy(
            {
                **candidate,
                "id": legacy_copy_id,
                "kind": "inference",
                "runtimeCopyId": legacy_reference,
                "storage": {
                    "connector": "legacy-fixture",
                    "reference": legacy_reference,
                },
                "promotionState": "not_applicable",
                "retention": {"mode": "delete_on_withdrawal"},
                "parentRuntimeCopyIds": [candidate["id"]],
            },
            context,
        )
        runtime.close()
        real_tombstone = local_connectors.LocalPrivacyConnector.tombstone_copy

        def fail_legacy_tombstone(
            connector,
            copy_id,
            *,
            state,
            retention,
            context,
        ):
            if copy_id == legacy_copy_id:
                raise ConnectorError(
                    "privacy_inventory_unavailable",
                    "Runtime copy inventory is temporarily unavailable.",
                    category="unavailable",
                    retryable=True,
                )
            return real_tombstone(
                connector,
                copy_id,
                state=state,
                retention=retention,
                context=context,
            )

        with mock.patch.object(
            local_connectors.LocalPrivacyConnector,
            "tombstone_copy",
            autospec=True,
            side_effect=fail_legacy_tombstone,
        ), self.assertRaises(RuntimeFailure):
            LocalRuntime(
                self.state_dir,
                self.taskset_dir,
                backends={configured_backend: LegacyNamedFixtureBackend()},
                environment="test",
                scope=RuntimeScope("tenant-one", "github/example"),
            )

        reopened = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={configured_backend: LegacyNamedFixtureBackend()},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(reopened.close)
        disclosed = reopened.disclose({"exportId": EXPORT_ID})["items"]
        copies_by_reference = {
            item["runtimeCopyId"]: item
            for item in disclosed
            if item["kind"] == "inference"
        }

        self.assertEqual(copies_by_reference[legacy_reference]["useState"], "deleted")
        self.assertEqual(copies_by_reference[current_reference]["useState"], "active")
        receipt = reopened.request_deletion(
            {"exportId": EXPORT_ID},
            requested_by="privacy-operator",
            reason="withdraw recovered alias result",
            idempotency_key="delete-recovered-alias-result",
        )
        self.assertEqual(receipt["state"], "completed")

    def test_upgrade_reconciles_backfilled_copies_against_completed_withdrawal(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        runtime.register_taskset(digest, upload, idempotency_key="legacy-upload")
        finished = self._wait_for_job(
            runtime,
            runtime.submit(
                backend="fixture",
                max_updates=2,
                max_seconds=5,
                max_credits=2,
                taskset_digest=f"sha256:{digest}",
            )["id"],
        )
        context = runtime._operation_context(
            "legacy-completed-deletion",
            max_seconds=30,
            owner=RuntimeOwner("human", "privacy-operator"),
            idempotency_key="legacy-completed-deletion",
        )
        receipt = runtime.connectors.privacy.create_deletion(
            {
                "selectors": {"exportId": EXPORT_ID},
                "requestedBy": "privacy-operator",
                "reason": "legacy completed withdrawal",
                "retention": None,
            },
            context,
        )
        runtime.connectors.privacy.update_deletion(
            receipt["id"],
            {
                **receipt,
                "state": "completed",
                "updatedAt": "2026-11-20T00:00:00Z",
                "completedAt": "2026-11-20T00:00:00Z",
            },
            expected_version=receipt["version"],
            context=context,
        )
        shutil.rmtree(self.state_dir / "privacy" / "copies")
        (self.state_dir / "privacy" / "copies").mkdir(mode=0o700)
        runtime.close()

        reopened = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(reopened.close)

        self.assertFalse((self.state_dir / "tasksets" / digest).exists())
        self.assertFalse(
            (self.state_dir / "candidates" / finished["candidateId"]).exists()
        )

    def test_deletion_api_derives_distinct_default_retry_keys_from_each_body(self):
        runtime = self._runtime()
        _server, _thread, base_url = self._serve(runtime)
        headers = {
            "Authorization": f"Bearer {TOKEN}",
            "Content-Type": "application/json",
        }

        first = self._http_json(
            request.Request(
                f"{base_url}/v1/deletions",
                data=json.dumps(
                    {
                        "selectors": {"exportId": "export_missing_one"},
                        "requestedBy": "privacy-operator",
                        "reason": "first withdrawal",
                    }
                ).encode(),
                headers=headers,
                method="POST",
            )
        )
        second = self._http_json(
            request.Request(
                f"{base_url}/v1/deletions",
                data=json.dumps(
                    {
                        "selectors": {"exportId": "export_missing_two"},
                        "requestedBy": "privacy-operator",
                        "reason": "second withdrawal",
                    }
                ).encode(),
                headers=headers,
                method="POST",
            )
        )

        self.assertNotEqual(first["id"], second["id"])
        self.assertEqual(first["state"], "completed")
        self.assertEqual(second["state"], "completed")

    def test_duplicate_deletion_returns_one_durable_receipt_across_restart(self):
        runtime = self._runtime()
        self._train(runtime)
        first = runtime.request_deletion(
            {"grantId": GRANT_ID},
            requested_by="privacy-operator",
            reason="grant withdrawn",
            idempotency_key="delete-grant",
        )
        same_retry = runtime.request_deletion(
            {"grantId": GRANT_ID},
            requested_by="privacy-operator",
            reason="grant withdrawn",
            idempotency_key="delete-grant",
        )
        self.assertEqual(same_retry["id"], first["id"])
        completed = self._wait_for_deletion(runtime, first["id"])
        runtime.close()

        reopened = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={"fixture": FixtureBackend()},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(reopened.close)
        duplicate = reopened.request_deletion(
            {"grantId": GRANT_ID},
            requested_by="privacy-operator",
            reason="grant withdrawn",
            idempotency_key="delete-grant-after-restart",
        )

        self.assertEqual(duplicate["id"], first["id"])
        reopened_receipt = reopened.deletion(first["id"])
        self.assertEqual(reopened_receipt["id"], completed["id"])
        self.assertEqual(reopened_receipt["state"], "completed")
        self.assertEqual(reopened_receipt["selectors"], completed["selectors"])
        self.assertEqual(reopened_receipt["items"], completed["items"])

    def test_revocation_index_reload_merges_a_concurrent_deletion(self):
        runtime = self._runtime()
        real_create = runtime.connectors.privacy.create_deletion
        real_list = runtime.connectors.privacy.list_deletions
        stale_loaded = threading.Event()
        release_stale = threading.Event()
        failures = []

        def create_deletion(record, context):
            if context.idempotency_key == "failing-deletion":
                raise ConnectorError(
                    "deletion_receipt_unavailable",
                    "Deletion storage is unavailable.",
                    category="unavailable",
                    retryable=True,
                )
            return real_create(record, context)

        def stale_list(states, context):
            snapshot = real_list(states, context)
            stale_loaded.set()
            if not release_stale.wait(5):
                raise AssertionError("stale revocation load was not released")
            return snapshot

        def fail_request():
            try:
                runtime.request_deletion(
                    {"grantId": "grant-unrelated"},
                    requested_by="privacy-operator",
                    reason="exercise recovery reload",
                    idempotency_key="failing-deletion",
                )
            except Exception as failure:
                failures.append(failure)

        with mock.patch.object(
            runtime.connectors.privacy,
            "create_deletion",
            side_effect=create_deletion,
        ), mock.patch.object(
            runtime.connectors.privacy,
            "list_deletions",
            side_effect=stale_list,
        ):
            failing = threading.Thread(target=fail_request)
            failing.start()
            self.assertTrue(stale_loaded.wait(5))
            revoked = runtime.request_deletion(
                {"exportId": EXPORT_ID},
                requested_by="privacy-operator",
                reason="concurrent consent withdrawal",
                idempotency_key="concurrent-deletion",
            )
            release_stale.set()
            failing.join(5)

        self.assertEqual(revoked["state"], "completed")
        self.assertEqual(len(failures), 1)
        self.assertIsInstance(failures[0], RuntimeFailure)
        with self.assertRaises(RuntimeFailure) as blocked:
            runtime.submit(
                backend="fixture",
                max_updates=1,
                max_seconds=5,
                max_credits=1,
            )
        self.assertEqual(blocked.exception.code, "deletion_revoked")

    def test_large_copy_inventory_keeps_receipt_details_bounded(self):
        runtime = self._runtime()
        context = runtime._operation_context(
            "seed-large-copy-inventory",
            max_seconds=30,
            owner=RuntimeOwner("service", "test"),
        )
        mounted = next(
            item
            for item in runtime.disclose({"exportId": EXPORT_ID})["items"]
            if item["kind"] == "taskset"
        )
        for index in range(250):
            runtime.connectors.privacy.put_copy(
                {
                    **mounted,
                    "id": f"copy_large_{index:04d}",
                    "kind": "inference",
                    "runtimeCopyId": f"inference:fixture:{index:064x}",
                    "storage": {
                        "connector": "fixture",
                        "reference": f"inference:fixture:{index:064x}",
                    },
                    "parentRuntimeCopyIds": [mounted["id"]],
                },
                context,
            )

        receipt = runtime.request_deletion(
            {"exportId": EXPORT_ID},
            requested_by="privacy-operator",
            reason="retain a large inventory",
            retention={
                "mode": "retain",
                "legalReason": "A documented hold applies.",
                "expiresAt": (
                    datetime.now(timezone.utc) + timedelta(days=3650)
                )
                .isoformat()
                .replace("+00:00", "Z"),
            },
            idempotency_key="retain-large-inventory",
        )

        self.assertLessEqual(len(receipt["items"]), 100)
        self.assertLessEqual(len(receipt["pendingItems"]), 100)
        self.assertEqual(receipt["itemCounts"]["retained"], 100)
        self.assertEqual(
            next(
                item["count"]
                for item in receipt["pendingItems"]
                if item["code"] == "deletion_batch_pending"
            ),
            151,
        )

        continued = runtime.deletion(receipt["id"])

        self.assertLessEqual(len(continued["items"]), 100)
        self.assertLessEqual(len(continued["pendingItems"]), 100)
        self.assertTrue(continued["detailsTruncated"])
        self.assertEqual(continued["itemCounts"]["retained"], 200)
        self.assertEqual(
            next(
                item["count"]
                for item in continued["pendingItems"]
                if item["code"] == "deletion_batch_pending"
            ),
            51,
        )
        completed = runtime.deletion(receipt["id"])
        self.assertEqual(completed["state"], "completed")
        repeated = runtime.deletion(receipt["id"])
        self.assertEqual(repeated["version"], completed["version"])

    def test_retained_receipt_item_preserves_copy_retention_metadata(self):
        runtime = self._runtime()
        context = runtime._operation_context(
            "retain-copy-before-overlap",
            max_seconds=30,
            owner=RuntimeOwner("service", "test"),
        )
        copy = next(
            item
            for item in runtime.disclose({"exportId": EXPORT_ID})["items"]
            if item["kind"] == "taskset"
        )
        retention = {
            "mode": "retain",
            "reason": "A records hold applies.",
            "legalReason": "A records hold applies.",
            "authority": "legal@example.com",
            "expiresAt": "2027-01-01T00:00:00Z",
        }
        runtime.connectors.privacy.tombstone_copy(
            copy["id"],
            state="retained",
            retention=retention,
            context=context,
        )

        receipt = runtime.request_deletion(
            {"exportId": EXPORT_ID},
            requested_by="privacy-operator",
            reason="overlapping withdrawal",
            idempotency_key="overlapping-retained-copy",
        )

        retained = next(
            item
            for item in receipt["items"]
            if item["runtimeCopyId"] == copy["runtimeCopyId"]
        )
        self.assertEqual(retained["state"], "retained")
        self.assertEqual(retained["retention"], retention)

    def test_partial_connector_failure_stays_retryable_and_completes_after_restart(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        real_delete = runtime.connectors.candidates.delete
        attempts = 0

        def fail_once(candidate_id, context):
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                raise ConnectorError(
                    "candidate_delete_unavailable",
                    "Candidate storage is temporarily unavailable.",
                    category="unavailable",
                    retryable=True,
                )
            return real_delete(candidate_id, context)

        with mock.patch.object(
            runtime.connectors.candidates, "delete", side_effect=fail_once
        ):
            requested = runtime.request_deletion(
                {"tasksetDigest": finished["tasksetDigest"]},
                requested_by="privacy-operator",
                reason="source taskset deleted",
                idempotency_key="delete-with-retry",
            )
            pending = requested

        self.assertEqual(pending["state"], "pending")
        self.assertTrue(pending["pendingItems"])
        self.assertTrue(all(item["retryable"] for item in pending["pendingItems"]))
        self.assertNotIn("completedAt", pending)
        runtime.close()

        reopened = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={"fixture": FixtureBackend()},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(reopened.close)
        completed = self._wait_for_deletion(reopened, requested["id"])

        self.assertEqual(completed["state"], "completed")
        self.assertEqual(completed["pendingItems"], [])
        self.assertGreaterEqual(attempts, 1)

    def test_restart_recovers_taskset_deletion_after_manifest_was_removed(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        runtime.register_taskset(
            digest,
            upload,
            idempotency_key="upload-before-partial-taskset-delete",
        )
        taskset_directory = self.state_dir / "tasksets" / digest

        real_rmtree = local_connectors.shutil.rmtree

        def fail_moved_taskset(path, *args, **kwargs):
            if Path(path).name == f".delete-{digest}":
                raise OSError("taskset removal interrupted")
            return real_rmtree(path, *args, **kwargs)

        with mock.patch.object(
            local_connectors.shutil,
            "rmtree",
            side_effect=fail_moved_taskset,
        ):
            receipt = runtime.request_deletion(
                {"tasksetDigest": f"sha256:{digest}"},
                requested_by="privacy-operator",
                reason="remove partially deleted taskset",
                idempotency_key="partial-taskset-delete",
            )

        self.assertEqual(receipt["state"], "pending")
        self.assertFalse(taskset_directory.exists())
        self.assertTrue(
            (self.state_dir / "tasksets" / f".delete-{digest}").is_dir()
        )
        runtime.close()
        reopened = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(reopened.close)
        completed = self._wait_for_deletion(reopened, receipt["id"])

        self.assertEqual(completed["state"], "completed")
        self.assertFalse(taskset_directory.exists())

    def test_restart_recovers_candidate_deletion_after_manifest_was_removed(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        candidate_directory = self.state_dir / "candidates" / finished["candidateId"]

        real_rmtree = local_connectors.shutil.rmtree

        def fail_moved_candidate(path, *args, **kwargs):
            if Path(path).name == f".delete-{finished['candidateId']}":
                raise OSError("candidate removal interrupted")
            return real_rmtree(path, *args, **kwargs)

        with mock.patch.object(
            local_connectors.shutil,
            "rmtree",
            side_effect=fail_moved_candidate,
        ):
            receipt = runtime.request_deletion(
                {"exportId": EXPORT_ID},
                requested_by="privacy-operator",
                reason="remove partially deleted candidate",
                idempotency_key="partial-candidate-delete",
            )

        self.assertEqual(receipt["state"], "pending")
        self.assertFalse(candidate_directory.exists())
        self.assertTrue(
            (
                self.state_dir
                / "candidates"
                / f".delete-{finished['candidateId']}"
            ).is_dir()
        )
        runtime.close()
        reopened = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={"fixture": FixtureBackend()},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(reopened.close)
        completed = self._wait_for_deletion(reopened, receipt["id"])

        self.assertEqual(completed["state"], "completed")
        self.assertFalse(candidate_directory.exists())

    def test_pending_revocation_cancels_racing_work_and_blocks_new_uses(self):
        started = self._control("deletion-job-started")
        release = self._control("deletion-job-release")
        runtime = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={
                "blocking": BlockingBackend(started, release),
                "fixture": FixtureBackend(),
            },
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(release.unlink, missing_ok=True)
        self.addCleanup(runtime.close)
        running = runtime.submit(
            backend="blocking", max_updates=2, max_seconds=30, max_credits=2
        )
        digest, upload = taskset_upload(self.taskset_dir)
        deadline = time.monotonic() + 5
        while not started.exists() and time.monotonic() < deadline:
            time.sleep(0.01)
        self.assertTrue(started.exists())

        deletion = runtime.request_deletion(
            {"exportId": EXPORT_ID},
            requested_by="privacy-operator",
            reason="consent withdrawn during training",
            idempotency_key="delete-racing-training",
        )

        self.assertEqual(deletion["state"], "pending")
        self.assertIn(
            {
                "kind": "job",
                "runtimeCopyId": running["id"],
                "code": "operation_cancelling",
                "retryable": True,
            },
            deletion["pendingItems"],
        )
        self.assertEqual(runtime.job(running["id"])["state"], "cancelled")
        self.assertEqual(runtime._lifecycle.operation(running["id"]).phase, "running")
        self.assertTrue((self.state_dir / "work" / running["id"]).is_dir())
        with self.assertRaises(RuntimeFailure) as blocked:
            runtime.submit(
                backend="fixture", max_updates=1, max_seconds=5, max_credits=1
            )
        self.assertEqual(blocked.exception.code, "deletion_revoked")
        for operation in (
            lambda: runtime.evaluate(self._evaluation()),
            lambda: runtime.promote(
                "candidate_" + "0" * 64,
                promoted_by="privacy-operator",
                expected_generation=0,
                idempotency_key="racing-promotion",
            ),
        ):
            with self.subTest(operation=operation):
                with self.assertRaises(RuntimeFailure):
                    operation()
        with self.assertRaises(RuntimeFailure) as upload_blocked:
            runtime.register_taskset(
                digest,
                upload,
                idempotency_key="upload-after-revocation",
            )
        self.assertEqual(upload_blocked.exception.code, "deletion_revoked")
        release.write_text("release", encoding="utf-8")
        self.assertEqual(self._wait_for_job(runtime, running["id"])["state"], "cancelled")
        receipt = self._wait_for_deletion(runtime, deletion["id"])
        self.assertEqual(receipt["state"], "completed")
        self.assertIsNone(runtime._lifecycle.operation(running["id"]))
        self.assertFalse((self.state_dir / "work" / running["id"]).exists())

    def test_cancelling_a_queued_job_does_not_keep_deletion_pending(self):
        started = self._control("queued-cancellation-started")
        release = self._control("queued-cancellation-release")
        runtime = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={"blocking": BlockingBackend(started, release)},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(release.write_text, "release", encoding="utf-8")
        self.addCleanup(runtime.close)
        running = runtime.submit(
            backend="blocking",
            max_updates=2,
            max_seconds=30,
            max_credits=2,
            idempotency_key="running-before-queued",
        )
        self.assertTrue(self._wait_for_path(started))
        queued = runtime.submit(
            backend="blocking",
            max_updates=2,
            max_seconds=30,
            max_credits=2,
            idempotency_key="queued-during-deletion",
        )

        receipt = runtime.request_deletion(
            {"exportId": EXPORT_ID},
            requested_by="privacy-operator",
            reason="cancel queued training",
            idempotency_key="delete-with-queued-job",
        )

        self.assertNotIn(
            queued["id"],
            {item["runtimeCopyId"] for item in receipt["pendingItems"]},
        )
        self.assertIn(
            queued["id"],
            {
                item["runtimeCopyId"]
                for item in receipt["items"]
                if item["state"] == "cancelled"
            },
        )
        release.write_text("release", encoding="utf-8")
        self.assertEqual(self._wait_for_job(runtime, running["id"])["state"], "cancelled")

    def test_withdrawal_cancels_in_flight_inference_before_receipt_completion(self):
        started = self._control("deletion-inference-started")
        release = self._control("deletion-inference-release")
        runtime = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={"fixture": BlockingInferenceBackend(started, release)},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(release.write_text, "release", encoding="utf-8")
        self.addCleanup(runtime.close)
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-before-inference-withdrawal",
        )
        failures = []

        def evaluate():
            try:
                runtime.evaluate(self._evaluation())
            except Exception as failure:
                failures.append(failure)

        thread = threading.Thread(target=evaluate)
        thread.start()
        deadline = time.monotonic() + 5
        while not started.exists() and time.monotonic() < deadline:
            time.sleep(0.01)
        self.assertTrue(started.exists())

        receipt = runtime.request_deletion(
            {"exportId": EXPORT_ID},
            requested_by="privacy-operator",
            reason="consent withdrawn during inference",
            idempotency_key="delete-in-flight-inference",
        )
        thread.join(5)

        self.assertFalse(thread.is_alive())
        receipt = self._wait_for_deletion(runtime, receipt["id"])
        self.assertEqual(receipt["state"], "completed")
        self.assertEqual(len(failures), 1)
        self.assertIsInstance(failures[0], RuntimeFailure)
        self.assertEqual(failures[0].code, "deletion_revoked")

    def test_withdrawal_waits_for_in_flight_retry_inventory_before_completion(self):
        started = self._control("retry-withdrawal-started")
        release = self._control("retry-withdrawal-release")
        calls = self._control("retry-withdrawal-calls")
        runtime = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={
                "fixture": CountingBlockingInferenceBackend(started, release, calls)
            },
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(release.write_text, "release", encoding="utf-8")
        self.addCleanup(runtime.close)
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-before-retry-withdrawal",
        )
        failures = []

        def evaluate():
            try:
                runtime.evaluate(
                    self._evaluation(),
                    idempotency_key="withdrawn-inference-retry",
                )
            except Exception as failure:
                failures.append(failure)

        thread = threading.Thread(target=evaluate)
        thread.start()
        deadline = time.monotonic() + 5
        while not started.exists() and time.monotonic() < deadline:
            time.sleep(0.01)
        receipt = runtime.request_deletion(
            {"exportId": EXPORT_ID},
            requested_by="privacy-operator",
            reason="withdraw during durable retry",
            idempotency_key="delete-during-durable-retry",
        )
        self.assertEqual(receipt["state"], "pending")
        disclosed_retry = next(
            item
            for item in runtime.disclose({"exportId": EXPORT_ID})["items"]
            if item["kind"] == "inference"
        )
        pending_retry = next(
            item for item in receipt["pendingItems"] if item["kind"] == "inference"
        )
        release.write_text("release", encoding="utf-8")
        thread.join(5)
        self.assertEqual(
            pending_retry["runtimeCopyId"],
            disclosed_retry["runtimeCopyId"],
        )
        completed = self._wait_for_deletion(runtime, receipt["id"])

        self.assertEqual(completed["state"], "completed")
        self.assertEqual(len(failures), 1)
        self.assertEqual(failures[0].code, "deletion_revoked")
        remaining = [
            path
            for path in (self.state_dir / "inference" / ".idempotency").rglob("*")
            if path.is_file()
        ]
        self.assertEqual(remaining, [])

    def test_candidate_inventory_is_durable_before_candidate_bytes(self):
        runtime = self._runtime()
        real_put = runtime.connectors.privacy.put_copy

        def fail_candidate(record, context):
            if record["kind"] == "candidate":
                raise ConnectorError(
                    "privacy_unavailable",
                    "Privacy inventory is unavailable.",
                    category="unavailable",
                    retryable=True,
                )
            return real_put(record, context)

        with mock.patch.object(
            runtime.connectors.privacy,
            "put_copy",
            side_effect=fail_candidate,
        ):
            finished = self._wait_for_job(
                runtime,
                runtime.submit(
                    backend="fixture",
                    max_updates=2,
                    max_seconds=5,
                    max_credits=2,
                )["id"],
            )

        self.assertEqual(finished["state"], "failed")
        self.assertEqual(
            list((self.state_dir / "candidates").glob("candidate_*")),
            [],
        )

    def test_taskset_inventory_is_reserved_before_uploaded_bytes(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(runtime.close)

        with mock.patch.object(
            runtime.connectors.privacy,
            "put_copy",
            side_effect=ConnectorError(
                "privacy_unavailable",
                "Privacy inventory is unavailable.",
                category="unavailable",
                retryable=True,
            ),
        ), self.assertRaises(RuntimeFailure) as failed:
            runtime.register_taskset(
                digest,
                upload,
                idempotency_key="upload-without-inventory",
            )

        self.assertEqual(failed.exception.code, "privacy_unavailable")
        self.assertFalse((self.state_dir / "tasksets" / digest).exists())

    def test_uncertain_upload_keeps_a_public_connectors_claimed_taskset(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(runtime.close)
        runtime.register_taskset(
            digest,
            upload,
            idempotency_key="accepted-public-connector-upload",
        )
        original = runtime.connectors.tasksets

        class PublicTasksetConnector:
            def register(self, bundle, context):
                original.register(bundle, context)
                raise ConnectorError(
                    "taskset_registration_unavailable",
                    "The registration result was unavailable.",
                    category="unavailable",
                    retryable=True,
                )

            def resolve(self, reference, context):
                return original.resolve(reference, context)

            def delete(self, reference, context):
                return original.delete(reference, context)

        runtime.connectors = replace(
            runtime.connectors,
            tasksets=PublicTasksetConnector(),
        )

        with self.assertRaises(RuntimeFailure) as uncertain:
            runtime.register_taskset(
                digest,
                upload,
                idempotency_key="uncertain-public-connector-upload",
            )

        self.assertEqual(uncertain.exception.code, "taskset_registration_unavailable")
        resolved = original.resolve(
            f"uploaded-taskset:{digest}",
            runtime._operation_context(
                "resolve-public-connector-upload",
                max_seconds=30,
                owner=RuntimeOwner("service", "test"),
            ),
        )
        self.assertEqual(str(resolved.digest), f"sha256:{digest}")

    def test_taskset_upload_releases_runtime_lock_and_deletion_tracks_it(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(runtime.close)
        started = threading.Event()
        release = threading.Event()
        uploaded = []
        upload_failures = []
        receipts = []
        deletion_failures = []
        original_register = runtime.connectors.tasksets.register

        def block_registration(bundle, context):
            started.set()
            if not release.wait(5):
                raise AssertionError("taskset upload was not released")
            return original_register(bundle, context)

        def register():
            try:
                uploaded.append(
                    runtime.register_taskset(
                        digest,
                        upload,
                        idempotency_key="slow-taskset-upload",
                    )
                )
            except Exception as failure:
                upload_failures.append(failure)

        def delete():
            try:
                receipts.append(
                    runtime.request_deletion(
                        {"exportId": EXPORT_ID},
                        requested_by="privacy-operator",
                        reason="withdraw during taskset upload",
                        idempotency_key="delete-during-taskset-upload",
                    )
                )
            except Exception as failure:
                deletion_failures.append(failure)

        with mock.patch.object(
            runtime.connectors.tasksets,
            "register",
            side_effect=block_registration,
        ):
            upload_thread = threading.Thread(target=register)
            deletion_thread = threading.Thread(target=delete)
            upload_thread.start()
            self.assertTrue(started.wait(5))
            deletion_thread.start()
            try:
                deletion_thread.join(0.5)
                self.assertFalse(
                    deletion_thread.is_alive(),
                    "deletion should not wait for bulk connector upload work",
                )
                self.assertEqual(deletion_failures, [])
                self.assertEqual(receipts[0]["state"], "pending")
            finally:
                release.set()
                upload_thread.join(5)
                deletion_thread.join(5)

        self.assertEqual(uploaded, [])
        self.assertEqual(len(upload_failures), 1)
        self.assertIsInstance(upload_failures[0], RuntimeFailure)
        self.assertEqual(upload_failures[0].code, "operation_cancelled")

    def test_inventory_failure_does_not_delete_a_preexisting_uploaded_taskset(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(runtime.close)
        runtime.register_taskset(digest, upload, idempotency_key="first-upload")
        copy_id = next(
            item["id"]
            for item in runtime.disclose({"tasksetDigest": f"sha256:{digest}"})["items"]
            if item["kind"] == "taskset"
        )
        (self.state_dir / "privacy" / "copies" / f"{copy_id}.json").unlink()

        with mock.patch.object(
            runtime.connectors.privacy,
            "put_copy",
            side_effect=ConnectorError(
                "privacy_unavailable",
                "Privacy inventory is unavailable.",
                category="unavailable",
                retryable=True,
            ),
        ), self.assertRaises(RuntimeFailure):
            runtime.register_taskset(
                digest,
                upload,
                idempotency_key="retry-existing-upload",
            )

        self.assertTrue((self.state_dir / "tasksets" / digest).is_dir())

    def test_original_key_retry_failure_does_not_delete_accepted_taskset(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(runtime.close)
        runtime.register_taskset(
            digest,
            upload,
            idempotency_key="accepted-original-key",
        )
        real_rmtree = local_connectors.shutil.rmtree

        def fail_retry_staging_cleanup(path, *args, **kwargs):
            if Path(path).name.startswith(".register-"):
                raise OSError("staging cleanup unavailable")
            return real_rmtree(path, *args, **kwargs)

        with mock.patch.object(
            local_connectors.shutil,
            "rmtree",
            side_effect=fail_retry_staging_cleanup,
        ), self.assertRaises(RuntimeFailure) as failed:
            runtime.register_taskset(
                digest,
                upload,
                idempotency_key="accepted-original-key",
            )

        self.assertEqual(failed.exception.code, "taskset_staging_unavailable")
        resolved = runtime.connectors.tasksets.resolve(
            f"uploaded-taskset:{digest}",
            runtime._operation_context(
                "resolve-original-key-retry",
                max_seconds=30,
                owner=RuntimeOwner("service", "test"),
            ),
        )
        self.assertEqual(str(resolved.digest), f"sha256:{digest}")

    def test_legacy_taskset_retry_record_prevents_failed_retry_rollback(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(runtime.close)
        runtime.register_taskset(
            digest,
            upload,
            idempotency_key="legacy-accepted-registration",
        )
        retry_path = (
            self.state_dir
            / "tasksets"
            / ".idempotency"
            / __import__("hashlib").sha256(
                b"legacy-accepted-registration"
            ).hexdigest()
        )
        retry = json.loads(retry_path.read_text(encoding="utf-8"))
        retry["reference"] = f"taskset:{digest}"
        retry_path.chmod(0o600)
        retry_path.write_text(json.dumps(retry), encoding="utf-8")
        retry_path.chmod(0o400)

        deleted = runtime.connectors.tasksets.delete_if_unclaimed(
            f"uploaded-taskset:{digest}",
            context=runtime._operation_context(
                "failed-current-prefix-registration",
                max_seconds=30,
                owner=RuntimeOwner("service", "test"),
                idempotency_key="failed-current-prefix-registration",
            ),
        )

        self.assertFalse(deleted)
        self.assertTrue((self.state_dir / "tasksets" / digest).is_dir())
        self.assertEqual(
            str(
                runtime.connectors.tasksets.resolve(
                    f"taskset:{digest}",
                    runtime._operation_context(
                        "resolve-legacy-registration",
                        max_seconds=30,
                        owner=RuntimeOwner("service", "test"),
                    ),
                ).digest
            ),
            f"sha256:{digest}",
        )

    def test_failed_upload_rollback_is_recovered_before_disclosure_or_deletion(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(runtime.close)
        delete_failure = ConnectorError(
            "taskset_delete_unavailable",
            "Taskset storage is unavailable.",
            category="unavailable",
            retryable=True,
        )
        real_register = runtime.connectors.tasksets.register

        def commit_then_fail(bundle, context):
            real_register(bundle, context)
            raise ConnectorError(
                "taskset_registration_unavailable",
                "Taskset storage may have committed the upload.",
                category="unavailable",
                retryable=True,
            )

        with mock.patch.object(
            runtime.connectors.tasksets,
            "register",
            side_effect=commit_then_fail,
        ), mock.patch.object(
            runtime.connectors.tasksets,
            "delete",
            side_effect=delete_failure,
        ), self.assertRaises(RuntimeFailure):
            runtime.register_taskset(
                digest,
                upload,
                idempotency_key="failed-upload-rollback",
            )

        self.assertTrue((self.state_dir / "tasksets" / digest).is_dir())
        disclosed = runtime.disclose({"tasksetDigest": f"sha256:{digest}"})
        self.assertEqual(len(disclosed["items"]), 1)
        self.assertEqual(disclosed["items"][0]["useState"], "active")
        receipt = runtime.request_deletion(
            {"tasksetDigest": f"sha256:{digest}"},
            requested_by="privacy-operator",
            reason="delete recovered upload",
            idempotency_key="delete-recovered-upload",
        )
        self.assertEqual(receipt["state"], "completed")
        self.assertFalse((self.state_dir / "tasksets" / digest).exists())

    def test_successful_taskset_retry_reactivates_failed_registration_inventory(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(runtime.close)
        real_register = runtime.connectors.tasksets.register
        attempts = 0

        def fail_once(bundle, context):
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                raise ConnectorError(
                    "taskset_unavailable",
                    "Taskset storage is unavailable.",
                    category="unavailable",
                    retryable=True,
                )
            return real_register(bundle, context)

        with mock.patch.object(
            runtime.connectors.tasksets,
            "register",
            side_effect=fail_once,
        ):
            with self.assertRaises(RuntimeFailure):
                runtime.register_taskset(
                    digest,
                    upload,
                    idempotency_key="failed-taskset-registration",
                )
            runtime.register_taskset(
                digest,
                upload,
                idempotency_key="successful-taskset-registration",
            )

        disclosed = runtime.disclose({"tasksetDigest": f"sha256:{digest}"})
        uploaded = next(
            item
            for item in disclosed["items"]
            if item["storage"]["reference"].startswith("uploaded-taskset:")
        )
        self.assertEqual(uploaded["useState"], "active")

    def test_legacy_failed_registration_cannot_delete_verified_taskset(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        runtime.register_taskset(digest, upload, idempotency_key="verified-upload")
        current = runtime.disclose({"tasksetDigest": f"sha256:{digest}"})["items"][0]
        legacy = {
            **current,
            "id": "copy_"
            + __import__("hashlib")
            .sha256(f"taskset\0uploaded:taskset:{digest}".encode())
            .hexdigest()[:32],
            "runtimeCopyId": f"uploaded:taskset:{digest}",
            "sourceTrainingExportId": "export_stale_failed_upload",
            "useState": "deleted",
            "retention": {
                "mode": "registration_failed",
                "deletedAt": "2026-11-20T00:00:00Z",
            },
        }
        context = runtime._operation_context(
            "legacy-registration",
            max_seconds=30,
            owner=RuntimeOwner("service", "test"),
        )
        runtime.connectors.privacy.put_copy(legacy, context)
        runtime.close()

        reopened = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(reopened.close)
        receipt = reopened.request_deletion(
            {"exportId": "export_stale_failed_upload"},
            requested_by="privacy-operator",
            reason="withdraw stale failed upload",
            idempotency_key="delete-stale-failed-upload",
        )

        self.assertEqual(receipt["state"], "completed")
        self.assertTrue((self.state_dir / "tasksets" / digest).is_dir())
        retained = next(
            item
            for item in receipt["items"]
            if item["runtimeCopyId"] == legacy["runtimeCopyId"]
        )
        self.assertEqual(retained["state"], "retained")

    def test_mounting_an_uploaded_taskset_reconciles_operator_retention(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        runtime.register_taskset(digest, upload, idempotency_key="upload-before-mount")
        runtime.close()

        mounted = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(mounted.close)
        receipt = mounted.request_deletion(
            {"exportId": EXPORT_ID},
            requested_by="privacy-operator",
            reason="training consent withdrawn",
            idempotency_key="delete-mounted-upload",
        )

        self.assertEqual(receipt["state"], "completed")
        taskset_item = next(
            item
            for item in receipt["items"]
            if item["kind"] == "taskset" and item["state"] == "retained"
        )
        self.assertEqual(taskset_item["state"], "retained")
        self.assertEqual(
            taskset_item["retention"]["mode"],
            "operator_managed",
        )
        self.assertTrue((self.taskset_dir / "taskset.json").is_file())
        self.assertFalse((self.state_dir / "tasksets" / digest).exists())

    def test_mount_after_completed_withdrawal_is_retained_and_never_reactivated(self):
        runtime = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        receipt = runtime.request_deletion(
            {"exportId": EXPORT_ID},
            requested_by="privacy-operator",
            reason="training consent withdrawn before mount",
            idempotency_key="delete-before-mount",
        )
        self.assertEqual(receipt["state"], "completed")
        runtime.close()

        mounted = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(mounted.close)
        disclosed = mounted.disclose({"exportId": EXPORT_ID})
        mounted_copy = next(
            item
            for item in disclosed["items"]
            if item["storage"]["reference"].startswith("mounted-taskset:")
        )

        self.assertEqual(mounted_copy["useState"], "retained")
        self.assertEqual(mounted_copy["retention"]["mode"], "operator_managed")
        reconciled = mounted.deletion(receipt["id"])
        self.assertEqual(reconciled["completedAt"], receipt["completedAt"])
        self.assertIn(
            mounted_copy["runtimeCopyId"],
            {item["runtimeCopyId"] for item in reconciled["items"]},
        )
        with self.assertRaises(RuntimeFailure) as blocked:
            mounted.submit(
                backend="fixture",
                max_updates=1,
                max_seconds=5,
                max_credits=1,
            )
        self.assertEqual(blocked.exception.code, "deletion_revoked")

    def test_disclosure_succeeds_when_best_effort_telemetry_fails(self):
        runtime = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
            observability=FailingObservability(),
        )
        self.addCleanup(runtime.close)

        disclosed = runtime.disclose({"exportId": EXPORT_ID})

        self.assertTrue(disclosed["items"])

    def test_superseded_registration_retention_does_not_retain_candidates(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        candidate = next(
            item
            for item in runtime.disclose({"exportId": EXPORT_ID})["items"]
            if item["kind"] == "candidate"
        )
        context = runtime._operation_context(
            "mark-candidate-superseded",
            max_seconds=30,
            owner=RuntimeOwner("service", "test"),
        )
        runtime.connectors.privacy.tombstone_copy(
            candidate["id"],
            state="active",
            retention={
                "mode": "superseded_registration",
                "reason": "legacy registration",
                "authority": "runtime migration",
            },
            context=context,
        )

        receipt = runtime.request_deletion(
            {"exportId": EXPORT_ID},
            requested_by="privacy-operator",
            reason="withdraw candidate",
            idempotency_key="delete-superseded-candidate",
        )

        candidate_item = next(
            item
            for item in receipt["items"]
            if item["runtimeCopyId"] == candidate["runtimeCopyId"]
        )
        self.assertEqual(candidate_item["state"], "deleted")
        with self.assertRaises(RuntimeFailure):
            runtime.candidate(finished["candidateId"])

    def test_taskset_rollback_does_not_delete_a_concurrently_accepted_registration(self):
        digest, upload = taskset_upload(self.taskset_dir)
        first = LocalRuntime(
            self.state_dir,
            None,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(first.close)
        inventory_started = threading.Event()
        allow_failure = threading.Event()
        real_put = first.connectors.privacy.put_copy

        def fail_after_concurrent_registration(record, context):
            if record["kind"] == "taskset":
                inventory_started.set()
                if not allow_failure.wait(5):
                    raise AssertionError("concurrent registration was not released")
                raise ConnectorError(
                    "privacy_unavailable",
                    "Privacy inventory is unavailable.",
                    category="unavailable",
                    retryable=True,
                )
            return real_put(record, context)

        failures = []

        def register_first():
            try:
                first.register_taskset(
                    digest,
                    upload,
                    idempotency_key="uncertain-first-registration",
                )
            except Exception as error:
                failures.append(error)

        with mock.patch.object(
            first.connectors.privacy,
            "put_copy",
            side_effect=fail_after_concurrent_registration,
        ):
            thread = threading.Thread(target=register_first)
            thread.start()
            self.assertTrue(inventory_started.wait(5))
            accepted = first.connectors.tasksets.register(
                taskset_bundle(self.taskset_dir),
                first._operation_context(
                    "accepted-second-registration",
                    max_seconds=30,
                    owner=RuntimeOwner("service", "test"),
                    idempotency_key="accepted-second-registration",
                ),
            )
            allow_failure.set()
            thread.join(5)

        self.assertEqual(len(failures), 1)
        self.assertTrue(accepted.created)
        resolved = first.connectors.tasksets.resolve(
            f"uploaded-taskset:{digest}",
            first._operation_context(
                "resolve-concurrent-registration",
                max_seconds=30,
                owner=RuntimeOwner("service", "test"),
            ),
        )
        self.assertEqual(str(resolved.digest), f"sha256:{digest}")

    def test_privacy_recovery_is_retried_before_normal_training_use(self):
        digest, upload = taskset_upload(self.taskset_dir)
        runtime = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(runtime.close)
        inventory_failure = ConnectorError(
            "privacy_unavailable",
            "Privacy inventory is unavailable.",
            category="unavailable",
            retryable=True,
        )
        cleanup_failure = ConnectorError(
            "taskset_delete_unavailable",
            "Taskset storage is unavailable.",
            category="unavailable",
            retryable=True,
        )

        with mock.patch.object(
            runtime.connectors.privacy,
            "put_copy",
            side_effect=inventory_failure,
        ), mock.patch.object(
            runtime.connectors.tasksets,
            "delete",
            side_effect=cleanup_failure,
        ), self.assertRaises(RuntimeFailure):
            runtime.register_taskset(
                digest,
                upload,
                idempotency_key="normal-use-recovery-failure",
            )

        finished = self._wait_for_job(
            runtime,
            runtime.submit(
                backend="fixture",
                max_updates=1,
                max_seconds=5,
                max_credits=1,
            )["id"],
        )
        self.assertEqual(finished["state"], "succeeded")

    def test_recovery_does_not_clear_a_new_overlapping_cleanup_failure(self):
        runtime = self._runtime()
        self._train(runtime)
        taskset_attempts = 0
        candidate_attempts = 0
        real_taskset_delete = runtime.connectors.tasksets.delete
        real_candidate_delete = runtime.connectors.candidates.delete

        def fail_taskset_once(reference, context):
            nonlocal taskset_attempts
            taskset_attempts += 1
            if taskset_attempts == 1:
                raise ConnectorError(
                    "taskset_delete_unavailable",
                    "Taskset cleanup is temporarily unavailable.",
                    category="unavailable",
                    retryable=True,
                )
            return real_taskset_delete(reference, context)

        def fail_candidate_twice(candidate_id, context):
            nonlocal candidate_attempts
            candidate_attempts += 1
            if candidate_attempts <= 3:
                raise ConnectorError(
                    "candidate_delete_unavailable",
                    "Candidate cleanup is temporarily unavailable.",
                    category="unavailable",
                    retryable=True,
                )
            return real_candidate_delete(candidate_id, context)

        with mock.patch.object(
            runtime.connectors.tasksets,
            "delete",
            side_effect=fail_taskset_once,
        ), mock.patch.object(
            runtime.connectors.candidates,
            "delete",
            side_effect=fail_candidate_twice,
        ):
            requested = runtime.request_deletion(
                {"exportId": EXPORT_ID},
                requested_by="privacy-operator",
                reason="overlapping cleanup recovery",
                idempotency_key="overlapping-cleanup-recovery",
            )
            overlapping = runtime.deletion(requested["id"])

        self.assertEqual(requested["state"], "pending")
        self.assertEqual(overlapping["state"], "pending")
        self.assertIn(
            "candidate_delete_unavailable",
            {item["code"] for item in overlapping["pendingItems"]},
        )
        completed = self._wait_for_deletion(runtime, requested["id"])
        self.assertEqual(completed["state"], "completed")

    def test_taskset_staging_cleanup_failure_keeps_receipt_polling_pending(self):
        runtime = self._runtime()
        staging = self.state_dir / "tasksets" / ".register-orphaned"
        staging.mkdir()
        (staging / "private-taskset.json").write_text("private", encoding="utf-8")
        unavailable = ConnectorError(
            "taskset_staging_unavailable",
            "Staged taskset data could not be removed.",
            category="unavailable",
            retryable=True,
        )

        with mock.patch.object(
            runtime.connectors.tasksets,
            "recover_staging",
            side_effect=unavailable,
        ):
            receipt = runtime.request_deletion(
                {"exportId": EXPORT_ID},
                requested_by="privacy-operator",
                reason="withdraw while staged bytes remain",
                idempotency_key="delete-with-staged-taskset",
            )
            polled = runtime.deletion(receipt["id"])

        self.assertEqual(receipt["state"], "pending")
        self.assertEqual(polled["state"], "pending")
        self.assertIn(
            "taskset_staging_unavailable",
            {item["code"] for item in polled["pendingItems"]},
        )
        completed = self._wait_for_deletion(runtime, receipt["id"])
        self.assertEqual(completed["state"], "completed")
        self.assertFalse(staging.exists())
        self.assertEqual(completed["pendingItems"], [])

    def test_created_at_is_normalized_in_disclosure_metadata(self):
        manifest_path = self.taskset_dir / "taskset.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["createdAt"] = "2026-11-30T08:30:00+00:00"
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        runtime = self._runtime()

        mounted = next(
            item
            for item in runtime.disclose({"exportId": EXPORT_ID})["items"]
            if item["kind"] == "taskset"
        )

        self.assertEqual(mounted["createdAt"], "2026-11-30T08:30:00Z")

    def test_concurrent_inference_retries_share_one_backend_execution(self):
        started = self._control("retry-inference-started")
        release = self._control("retry-inference-release")
        calls = self._control("retry-inference-calls")
        runtime = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={
                "fixture": CountingBlockingInferenceBackend(started, release, calls)
            },
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(release.write_text, "release", encoding="utf-8")
        self.addCleanup(runtime.close)
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-before-retry",
        )
        responses = []
        failures = []

        def evaluate():
            try:
                responses.append(
                    runtime.evaluate(
                        self._evaluation(),
                        idempotency_key="same-inference",
                    )
                )
            except Exception as failure:
                failures.append(failure)

        first = threading.Thread(target=evaluate)
        second = threading.Thread(target=evaluate)
        first.start()
        deadline = time.monotonic() + 5
        while not started.exists() and time.monotonic() < deadline:
            time.sleep(0.01)
        self.assertTrue(started.exists())
        second.start()
        time.sleep(0.05)
        release.write_text("release", encoding="utf-8")
        first.join(5)
        second.join(5)

        self.assertFalse(failures)
        self.assertEqual(len(responses), 2)
        self.assertEqual(responses[0], responses[1])
        self.assertEqual(calls.read_text(encoding="utf-8").splitlines(), ["predict"])
        self.assertEqual(runtime._inference_idempotency_locks, {})

    def test_conflicting_inference_retry_preserves_first_result(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-conflicting-retry",
        )
        first = runtime.evaluate(
            self._evaluation(),
            idempotency_key="stable-inference-result",
        )
        changed = self._evaluation()
        changed["images"] = ["data:image/png;base64,AA=="]

        with self.assertRaises(RuntimeFailure) as conflict:
            runtime.evaluate(changed, idempotency_key="stable-inference-result")

        self.assertEqual(conflict.exception.code, "idempotency_conflict")
        self.assertEqual(
            runtime.evaluate(
                self._evaluation(),
                idempotency_key="stable-inference-result",
            ),
            first,
        )

    def test_retry_waiter_refreshes_promotion_metadata_before_reusing_result(self):
        started = self._control("metadata-refresh-started")
        release = self._control("metadata-refresh-release")
        calls = self._control("metadata-refresh-calls")
        runtime = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={
                "fixture": CountingBlockingInferenceBackend(started, release, calls)
            },
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(release.write_text, "release", encoding="utf-8")
        self.addCleanup(runtime.close)
        first_candidate = self._train(runtime)
        runtime.promote(
            first_candidate["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-first-lineage",
        )

        second_taskset = write_taskset(
            self,
            [
                make_task(10, answer=False),
                make_task(11, split="test", answer=False),
            ],
        )
        second_manifest_path = second_taskset / "taskset.json"
        second_manifest = json.loads(second_manifest_path.read_text(encoding="utf-8"))
        first_manifest = json.loads(
            (self.taskset_dir / "taskset.json").read_text(encoding="utf-8")
        )
        second_manifest.update(
            {
                "exportId": first_manifest["exportId"],
                "provenance": first_manifest["provenance"],
                "retention": first_manifest["retention"],
            }
        )
        second_manifest_path.write_text(json.dumps(second_manifest), encoding="utf-8")
        second_digest, second_upload = taskset_upload(second_taskset)
        runtime.register_taskset(
            second_digest,
            second_upload,
            idempotency_key="register-second-lineage",
        )
        second_candidate = self._wait_for_job(
            runtime,
            runtime.submit(
                backend="fixture",
                max_updates=8,
                max_seconds=5,
                max_credits=8,
                taskset_digest=f"sha256:{second_digest}",
                idempotency_key="train-second-lineage",
            )["id"],
        )
        self.assertEqual(second_candidate["state"], "succeeded")
        failures = []

        def evaluate():
            try:
                runtime.evaluate(
                    self._evaluation(),
                    idempotency_key="wait-across-promotion",
                )
            except Exception as error:
                failures.append(error)

        first = threading.Thread(target=evaluate)
        second = threading.Thread(target=evaluate)
        first.start()
        self.assertTrue(self._wait_for_path(started))
        second.start()
        time.sleep(0.05)
        runtime.promote(
            second_candidate["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=1,
            idempotency_key="promote-second-lineage",
        )
        release.write_text("release", encoding="utf-8")
        first.join(5)
        second.join(5)

        self.assertEqual(len(failures), 1)
        self.assertIsInstance(failures[0], RuntimeFailure)
        self.assertEqual(failures[0].code, "idempotency_conflict")

    def test_failed_inference_retry_cannot_cross_a_later_promotion(self):
        failed = self._control("lineage-inference-failed")
        runtime = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={"fixture": FailOnceInferenceBackend(failed)},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(failed.unlink, missing_ok=True)
        self.addCleanup(runtime.close)
        first = self._train(runtime)
        runtime.promote(
            first["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-before-lineage-failure",
        )
        with self.assertRaises(RuntimeFailure) as initial:
            runtime.evaluate(
                self._evaluation(),
                idempotency_key="failed-lineage-retry",
            )
        self.assertEqual(initial.exception.code, "inference_failed")
        second = self._train_distinct_candidate(runtime)
        runtime.promote(
            second["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=1,
            idempotency_key="promote-after-lineage-failure",
        )

        with self.assertRaises(RuntimeFailure) as conflict:
            runtime.evaluate(
                self._evaluation(),
                idempotency_key="failed-lineage-retry",
            )

        self.assertEqual(conflict.exception.code, "idempotency_conflict")

    def test_inference_reservation_connector_error_is_a_stable_runtime_failure(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-before-reservation-failure",
        )
        real_get = runtime.connectors.privacy.get_copy
        calls = 0

        def fail_retry_reservation(copy_id, context):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise ConnectorError(
                    "privacy_unavailable",
                    "Privacy storage is unavailable.",
                    category="unavailable",
                    retryable=True,
                )
            return real_get(copy_id, context)

        with mock.patch.object(
            runtime.connectors.privacy,
            "get_copy",
            side_effect=fail_retry_reservation,
        ), self.assertRaises(RuntimeFailure) as failed:
            runtime.evaluate(
                self._evaluation(),
                idempotency_key="reservation-connector-failure",
            )

        self.assertEqual(failed.exception.code, "privacy_unavailable")
        self.assertEqual(failed.exception.status, 503)
        self.assertEqual(runtime._inference_idempotency_locks, {})

    def test_inference_activation_connector_error_is_a_stable_runtime_failure(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-before-activation-failure",
        )
        real_tombstone = runtime.connectors.privacy.tombstone_copy

        def fail_inference_activation(copy_id, *, state, retention, context):
            if state == "active":
                raise ConnectorError(
                    "privacy_unavailable",
                    "Privacy storage is unavailable.",
                    category="unavailable",
                    retryable=True,
                )
            return real_tombstone(
                copy_id,
                state=state,
                retention=retention,
                context=context,
            )

        with mock.patch.object(
            runtime.connectors.privacy,
            "tombstone_copy",
            side_effect=fail_inference_activation,
        ), self.assertRaises(RuntimeFailure) as failed:
            runtime.evaluate(
                self._evaluation(),
                idempotency_key="activation-connector-failure",
            )

        self.assertEqual(failed.exception.code, "privacy_unavailable")
        self.assertEqual(failed.exception.status, 503)
        self.assertEqual(runtime._inference_idempotency_locks, {})

    def test_inference_work_directory_failure_releases_retry_and_cancellation_state(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-before-work-failure",
        )
        original_mkdir = Path.mkdir

        def fail_inference_work(path, *args, **kwargs):
            if path.parent.name == "work" and path.name.startswith("inference_"):
                raise OSError("disk unavailable")
            return original_mkdir(path, *args, **kwargs)

        with mock.patch.object(Path, "mkdir", new=fail_inference_work):
            with self.assertRaises(RuntimeFailure) as failed:
                runtime.evaluate(
                    self._evaluation(),
                    idempotency_key="work-directory-failure",
                )

        self.assertEqual(failed.exception.code, "work_directory_unavailable")
        self.assertEqual(runtime._inference_idempotency_locks, {})
        self.assertFalse(runtime._lifecycle.matching({"exportId": EXPORT_ID}, set()))
        self.assertFalse(
            any(
                item["kind"] == "inference"
                and item["useState"] == "registering"
                for item in runtime.disclose({"exportId": EXPORT_ID})["items"]
            )
        )

    def test_inference_artifact_failure_removes_work_directory(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-before-artifact-failure",
        )

        with mock.patch.object(
            runtime.local_connectors.candidates,
            "artifact_path",
            side_effect=ConnectorError(
                "candidate_not_found",
                "The candidate artifact was not found.",
                category="not_found",
            ),
        ), self.assertRaises(RuntimeFailure):
            runtime.evaluate(
                self._evaluation(),
                idempotency_key="artifact-failure",
            )

        self.assertEqual(
            list((self.state_dir / "work").glob("inference_*")),
            [],
        )
        self.assertEqual(runtime._inference_idempotency_locks, {})
        self.assertFalse(runtime._lifecycle.matching({"exportId": EXPORT_ID}, set()))

    def test_inference_work_cleanup_failure_keeps_withdrawal_pending(self):
        runtime = self._runtime()
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-before-cleanup-failure",
        )
        real_rmtree = shutil.rmtree

        def fail_inference_cleanup(path, *args, **kwargs):
            path = Path(path)
            if path.parent.name == "work" and path.name.startswith("inference_"):
                raise OSError("work cleanup unavailable")
            return real_rmtree(path, *args, **kwargs)

        with mock.patch(
            "replica_brand_check.runtime.shutil.rmtree",
            side_effect=fail_inference_cleanup,
        ):
            with self.assertRaises(RuntimeFailure) as cleanup_failure:
                runtime.evaluate(
                    self._evaluation(),
                    idempotency_key="cleanup-failure-inference",
                )
            self.assertEqual(
                cleanup_failure.exception.code,
                "private_work_cleanup_unavailable",
            )
            self.assertTrue(list((self.state_dir / "work").glob("inference_*")))
            receipt = runtime.request_deletion(
                {"exportId": EXPORT_ID},
                requested_by="privacy-operator",
                reason="withdraw with residual work",
                idempotency_key="delete-with-residual-work",
            )

        self.assertEqual(receipt["state"], "pending")
        self.assertTrue(
            any(
                item["code"] == "work_directory_cleanup_unavailable"
                for item in receipt["pendingItems"]
            )
        )

    def test_training_work_cleanup_failure_keeps_withdrawal_pending(self):
        runtime = self._runtime()
        real_remove = runtime._remove_private_work_directory

        def fail_terminal_job_cleanup(work):
            if work.name.startswith("job_") and work.exists():
                raise ConnectorError(
                    "private_work_cleanup_unavailable",
                    "Temporary private runtime data could not be removed.",
                    category="unavailable",
                    retryable=True,
                )
            return real_remove(work)

        with mock.patch.object(
            runtime,
            "_remove_private_work_directory",
            side_effect=fail_terminal_job_cleanup,
        ):
            job = runtime.submit(
                backend="fixture",
                max_updates=2,
                max_seconds=5,
                max_credits=2,
                idempotency_key="training-cleanup-failure",
            )
            terminal = self._wait_for_job(runtime, job["id"])
            deadline = time.monotonic() + 5
            while (
                runtime._lifecycle.operation(job["id"]) is None
                or runtime._lifecycle.operation(job["id"]).phase != "cleanup_failed"
            ) and time.monotonic() < deadline:
                time.sleep(0.01)

            self.assertEqual(
                runtime._lifecycle.operation(job["id"]).phase,
                "cleanup_failed",
            )
            self.assertTrue((self.state_dir / "work" / job["id"]).is_dir())
            receipt = runtime.request_deletion(
                {"exportId": EXPORT_ID},
                requested_by="privacy-operator",
                reason="withdraw with residual training work",
                idempotency_key="delete-with-training-cleanup-failure",
            )

        self.assertIn(terminal["state"], {"succeeded", "failed", "cancelled"})
        self.assertEqual(receipt["state"], "pending")
        self.assertIn(
            {
                "kind": "job",
                "runtimeCopyId": job["id"],
                "code": "work_directory_cleanup_unavailable",
                "retryable": True,
            },
            receipt["pendingItems"],
        )
        completed = self._wait_for_deletion(runtime, receipt["id"])
        self.assertEqual(completed["state"], "completed")
        self.assertFalse((self.state_dir / "work" / job["id"]).exists())

    def test_invalid_inference_response_removes_uninventoried_retry_result(self):
        runtime = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={"fixture": InvalidInferenceResultBackend()},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(runtime.close)
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-invalid-response",
        )

        with self.assertRaises(RuntimeFailure) as invalid:
            runtime.evaluate(
                self._evaluation(),
                idempotency_key="invalid-response-retry",
            )

        self.assertEqual(invalid.exception.code, "inference_failed")
        self.assertEqual(
            [
                path
                for path in (self.state_dir / "inference" / ".idempotency").rglob("*")
                if path.is_file()
            ],
            [],
        )
        with self.assertRaises(RuntimeFailure):
            runtime.evaluate(
                self._evaluation(),
                idempotency_key="invalid-response-retry",
            )
        self.assertEqual(
            [
                path
                for path in (self.state_dir / "inference" / ".idempotency").rglob("*")
                if path.is_file()
            ],
            [],
        )

    def test_successful_keyed_inference_retry_reopens_deleted_copy(self):
        failed = self._control("keyed-inference-failed")
        runtime = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={"fixture": FailOnceInferenceBackend(failed)},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(failed.unlink, missing_ok=True)
        self.addCleanup(runtime.close)
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-before-keyed-retry",
        )

        with self.assertRaises(RuntimeFailure) as first:
            runtime.evaluate(
                self._evaluation(),
                idempotency_key="retry-after-invalid-result",
            )

        self.assertEqual(first.exception.code, "inference_failed")
        retry_copy = next(
            item
            for item in runtime.disclose({"exportId": EXPORT_ID})["items"]
            if item["kind"] == "inference"
        )
        self.assertEqual(retry_copy["useState"], "deleted")

        result = runtime.evaluate(
            self._evaluation(),
            idempotency_key="retry-after-invalid-result",
        )
        reopened = next(
            item
            for item in runtime.disclose({"exportId": EXPORT_ID})["items"]
            if item["id"] == retry_copy["id"]
        )

        self.assertEqual(result["candidateId"], finished["candidateId"])
        self.assertEqual(reopened["useState"], "active")

    def test_failed_inference_cleanup_remains_inventoried_for_deletion_retry(self):
        runtime = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={"fixture": InvalidInferenceResultBackend()},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(runtime.close)
        finished = self._train(runtime)
        runtime.promote(
            finished["candidateId"],
            promoted_by="privacy-operator",
            expected_generation=0,
            idempotency_key="promote-cleanup-failure",
        )
        connector = runtime.inference_connectors["fixture"]
        real_delete = connector.delete
        failure = ConnectorError(
            "inference_result_delete_unavailable",
            "Retry storage is unavailable.",
            category="unavailable",
            retryable=True,
        )

        # Patch the class, not the connector instance. The instance is serialized into the
        # spawned inference worker on Python 3.14, and an instance-level MagicMock is not picklable.
        with mock.patch.object(type(connector), "delete", side_effect=failure):
            with self.assertRaises(RuntimeFailure):
                runtime.evaluate(
                    self._evaluation(),
                    idempotency_key="cleanup-failure-retry",
                )
            disclosed = runtime.disclose({"exportId": EXPORT_ID})
            retry_copy = next(
                item for item in disclosed["items"] if item["kind"] == "inference"
            )
            self.assertEqual(retry_copy["useState"], "registering")
            receipt = runtime.request_deletion(
                {"exportId": EXPORT_ID},
                requested_by="privacy-operator",
                reason="delete failed retry cleanup",
                idempotency_key="delete-failed-retry-cleanup",
            )
            self.assertEqual(receipt["state"], "pending")

        self.assertTrue(real_delete(retry_copy["storage"]["reference"], runtime._operation_context(
            "cleanup-retry",
            max_seconds=30,
            owner=RuntimeOwner("service", "test"),
        )))
        completed = self._wait_for_deletion(runtime, receipt["id"])
        self.assertEqual(completed["state"], "completed")

    def test_explicit_missing_mounted_taskset_fails_startup(self):
        missing = self._control("missing-taskset")

        with self.assertRaises(TasksetError):
            LocalRuntime(
                self.state_dir,
                missing,
                environment="test",
                scope=RuntimeScope("tenant-one", "github/example"),
            )

    def test_changed_mounted_taskset_fails_immutable_reference_check(self):
        runtime = self._runtime()
        reference = runtime.local_connectors.taskset_reference
        tasks = self.taskset_dir / "tasks.jsonl"
        tasks.write_text(
            tasks.read_text(encoding="utf-8").replace(
                "Put a visible label above every form field.",
                "A changed mounted taskset.",
            ),
            encoding="utf-8",
        )

        with self.assertRaises(ConnectorError) as damaged:
            runtime.connectors.tasksets.resolve(
                reference,
                runtime._operation_context(
                    "resolve-changed-mounted",
                    max_seconds=30,
                    owner=RuntimeOwner("service", "test"),
                ),
            )

        self.assertEqual(damaged.exception.code, "taskset_damaged")

    def test_completed_receipt_is_not_rewritten_without_new_active_copies(self):
        runtime = self._runtime()
        receipt = runtime.request_deletion(
            {"exportId": EXPORT_ID},
            requested_by="privacy-operator",
            reason="complete once",
            idempotency_key="complete-once",
        )
        runtime.close()

        reopened = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(reopened.close)
        unchanged = reopened.deletion(receipt["id"])

        self.assertEqual(unchanged["version"], receipt["version"])
        self.assertEqual(unchanged["completedAt"], receipt["completedAt"])

    def _runtime(self):
        runtime = LocalRuntime(
            self.state_dir,
            self.taskset_dir,
            backends={"fixture": FixtureBackend()},
            environment="test",
            scope=RuntimeScope("tenant-one", "github/example"),
        )
        self.addCleanup(runtime.close)
        return runtime

    def _force_copy_state(self, copy_id, state):
        path = self.state_dir / "privacy" / "copies" / f"{copy_id}.json"
        record = json.loads(path.read_text(encoding="utf-8"))
        record["useState"] = state
        record["state"] = state
        path.write_text(json.dumps(record), encoding="utf-8")

    def _control(self, name):
        return self.state_dir.with_name(f"{self.state_dir.name}-{name}")

    @staticmethod
    def _wait_for_path(path):
        deadline = time.monotonic() + 5
        while not path.exists() and time.monotonic() < deadline:
            time.sleep(0.01)
        return path.exists()

    @staticmethod
    def _aggregate_digest(values):
        import hashlib

        return "sha256:" + hashlib.sha256(
            json.dumps(values, sort_keys=True, separators=(",", ":")).encode()
        ).hexdigest()

    def _train(self, runtime, *, backend="fixture"):
        job = runtime.submit(
            backend=backend, max_updates=8, max_seconds=5, max_credits=8
        )
        finished = self._wait_for_job(runtime, job["id"])
        self.assertEqual(finished["state"], "succeeded")
        return finished

    def _train_distinct_candidate(self, runtime):
        second_taskset = write_taskset(
            self,
            [
                make_task(10, answer=False),
                make_task(11, split="test", answer=False),
            ],
        )
        second_manifest_path = second_taskset / "taskset.json"
        second_manifest = json.loads(second_manifest_path.read_text(encoding="utf-8"))
        first_manifest = json.loads(
            (self.taskset_dir / "taskset.json").read_text(encoding="utf-8")
        )
        second_manifest.update(
            {
                "exportId": first_manifest["exportId"],
                "provenance": first_manifest["provenance"],
                "retention": first_manifest["retention"],
            }
        )
        second_manifest_path.write_text(json.dumps(second_manifest), encoding="utf-8")
        digest, upload = taskset_upload(second_taskset)
        runtime.register_taskset(
            digest,
            upload,
            idempotency_key="register-distinct-candidate-taskset",
        )
        candidate = self._wait_for_job(
            runtime,
            runtime.submit(
                backend="fixture",
                max_updates=8,
                max_seconds=5,
                max_credits=8,
                taskset_digest=f"sha256:{digest}",
                idempotency_key="train-distinct-candidate",
            )["id"],
        )
        self.assertEqual(candidate["state"], "succeeded")
        return candidate

    def _evaluation(self):
        task = make_task(99, split="test", answer=True)
        return {
            "state": task["state"],
            "images": [
                "data:image/png;base64," + base64.b64encode(PNG).decode("ascii")
            ],
            "questions": {RULE: task["questions"][RULE]},
        }

    def _wait_for_job(self, runtime, job_id):
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            job = runtime.job(job_id)
            if job["state"] in {"succeeded", "failed", "cancelled"}:
                return job
            time.sleep(0.01)
        self.fail(f"job {job_id} did not finish")

    def _wait_for_deletion(self, runtime, deletion_id, *, state="completed"):
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            receipt = runtime.deletion(deletion_id)
            if receipt["state"] == state:
                return receipt
            if receipt["state"] == "failed":
                self.fail(f"deletion {deletion_id} failed: {receipt}")
            time.sleep(0.01)
        self.fail(f"deletion {deletion_id} did not reach {state}")

    def _serve(self, runtime):
        server = RuntimeHTTPServer(("127.0.0.1", 0), runtime, TOKEN)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 1)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return server, thread, f"http://127.0.0.1:{server.server_address[1]}"

    def _http_json(self, http_request):
        with request.urlopen(http_request) as response:
            return json.load(response)

    def _http_error(self, http_request):
        with self.assertRaises(error.HTTPError) as failed:
            request.urlopen(http_request)
        with failed.exception as response:
            return response.code, json.load(response)

    def _assert_content_free(self, value):
        serialized = json.dumps(value, sort_keys=True)
        self.assertNotIn("Put a visible label", serialized)
        self.assertNotIn("data:image", serialized)
        self.assertNotIn(base64.b64encode(PNG).decode("ascii"), serialized)
        for forbidden in ("questions", "labels", "tasks", "images", "evidence"):
            self.assertNotIn(forbidden, self._nested_keys(value))

    def _nested_keys(self, value):
        if isinstance(value, dict):
            return set(value).union(
                *(self._nested_keys(item) for item in value.values())
            )
        if isinstance(value, list):
            return set().union(*(self._nested_keys(item) for item in value))
        return set()


if __name__ == "__main__":
    unittest.main()
