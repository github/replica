"""Durable filesystem coverage for the real local connector bundle."""

from __future__ import annotations

import hashlib
import json
import os
import pickle
import shutil
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
from unittest import mock

from replica_brand_check.connector_conformance import (
    ConnectorConformanceFixture,
    connector_conformance,
)
from replica_brand_check.connectors import (
    Artifact,
    Candidate,
    Cancellation,
    ConnectorError,
    ContentDigest,
    OperationContext,
    RuntimeOwner,
    RuntimeScope,
    TrainingResult,
    Usage,
)
from replica_brand_check import local_connectors
from replica_brand_check.local_connectors import create_local_connector_bundle
from tests.support import make_task, taskset_bundle, write_taskset


_RESOURCES = []


class _CleanupSuite(unittest.TestSuite):
    def run(self, result, debug=False):
        try:
            return super().run(result, debug)
        finally:
            _cleanup_resources()


class _FixtureBackend:
    name = "fixture"
    production_eligible = False
    supports_hard_credit_budget = True

    def train(self, *args, **kwargs):
        return TrainingResult(
            adapter_name="adapter.bin",
            adapter=b"adapter",
            baseline_report={"meanReward": 0.5},
            candidate_report={"meanReward": 0.75},
            metadata={},
            updates_completed=kwargs["max_updates"],
        )

    def predict(self, *args, **kwargs):
        raise AssertionError("context-aware inference should use predict_with_context")

    def predict_with_context(self, *args, **kwargs):
        return {"operationId": kwargs["context"].operation_id}


class _CountingInferenceBackend(_FixtureBackend):
    def __init__(self):
        self.calls = 0

    def predict_with_context(self, *args, **kwargs):
        self.calls += 1
        time.sleep(0.05)
        return super().predict_with_context(*args, **kwargs)


class _NamedInferenceBackend(_FixtureBackend):
    def __init__(self, name):
        self.name = name

    def predict_with_context(self, *args, **kwargs):
        return {
            "backend": self.name,
            **super().predict_with_context(*args, **kwargs),
        }


class _OverBudgetBackend(_FixtureBackend):
    name = "over-budget"

    def train(self, *args, **kwargs):
        return replace(
            super().train(*args, **kwargs),
            updates_completed=kwargs["max_updates"] + 1,
        )


class _AuthoritativeUsageBackend(_FixtureBackend):
    def __init__(self, usage):
        self.usage = usage

    def train(self, *args, **kwargs):
        return replace(super().train(*args, **kwargs), usage=self.usage)


def _digest(data: bytes) -> ContentDigest:
    return ContentDigest("sha256", hashlib.sha256(data).hexdigest())


def _context(
    scope: RuntimeScope,
    operation_id: str,
    *,
    max_credits: float | None = None,
    budget_mode: str = "none",
) -> OperationContext:
    return OperationContext(
        operation_id=operation_id,
        idempotency_key=operation_id,
        scope=scope,
        owner=RuntimeOwner("worker", "local-connector-test"),
        deadline=time.monotonic() + 5,
        cancellation=Cancellation(),
        max_credits=max_credits,
        budget_mode=budget_mode,
    )


def _candidate(name: str) -> Candidate:
    artifact = Artifact(
        digest=_digest(name.encode()),
        media_type="application/octet-stream",
        data=name.encode(),
    )
    return Candidate(
        id=f"candidate_{name}",
        digest=_digest(f"candidate:{name}".encode()),
        manifest={"name": name, "artifact": str(artifact.digest)},
        artifacts=(artifact,),
    )


def _new_bundle(
    case: unittest.TestCase,
    *,
    scope: RuntimeScope | None = None,
    backends=None,
):
    taskset_directory = write_taskset(
        case,
        [
            make_task(1, answer=True),
            make_task(2, split="test", answer=True),
        ],
    )
    state_directory = taskset_directory.parent / f"{taskset_directory.name}-state"
    case.addCleanup(shutil.rmtree, state_directory, True)
    selected_scope = scope or RuntimeScope("tenant-one", "github/example")
    bundle = create_local_connector_bundle(
        state_directory,
        taskset_directory,
        backends or {"fixture": _FixtureBackend()},
        scope=selected_scope,
    )
    case.addCleanup(bundle.close)
    return bundle, state_directory, selected_scope


def _conformance_fixture() -> ConnectorConformanceFixture:
    holder = tempfile.TemporaryDirectory()
    case = unittest.TestCase()
    taskset_directory = write_taskset(
        case,
        [
            make_task(1, answer=True),
            make_task(2, split="test", answer=True),
        ],
    )
    scope = RuntimeScope("tenant-one", "github/example")
    other_repository_scope = RuntimeScope("tenant-one", "github/other")
    other_tenant_scope = RuntimeScope("tenant-two", "github/example")
    bundle = create_local_connector_bundle(
        Path(holder.name) / "state",
        taskset_directory,
        {"fixture": _FixtureBackend()},
        scope=scope,
    )
    _RESOURCES.append((bundle, case, holder))
    return ConnectorConformanceFixture(
        connectors=bundle.connectors,
        scope=scope,
        other_repository_scope=other_repository_scope,
        other_tenant_scope=other_tenant_scope,
        taskset_bundle=taskset_bundle(taskset_directory),
        taskset_digest=bundle.taskset_digest,
        taskset_reference=bundle.taskset_reference,
        usage=bundle.observability.records,
    )


def load_tests(loader, tests, pattern):
    del loader, pattern
    tests.addTests(connector_conformance("local-filesystem", _conformance_fixture))
    return _CleanupSuite(tests)


def tearDownModule():
    _cleanup_resources()


def _cleanup_resources():
    while _RESOURCES:
        bundle, case, holder = _RESOURCES.pop()
        bundle.close()
        case.doCleanups()
        holder.cleanup()


class LocalConnectorPersistenceTest(unittest.TestCase):
    def test_legacy_mounted_taskset_reference_remains_operator_retained(self):
        bundle, _, scope = _new_bundle(self)
        connector = bundle.connectors.tasksets
        legacy_reference = f"taskset:{bundle.taskset_digest.value}"

        with self.assertRaises(ConnectorError) as retained:
            connector.delete(
                legacy_reference,
                _context(scope, "delete-legacy-mounted-taskset"),
            )

        self.assertEqual(retained.exception.code, "taskset_retention_required")
        conflicting = replace(
            taskset_bundle(bundle.tasksets.taskset.directory),
            tasks=(make_task(99, answer=False),),
            digest=bundle.taskset_digest,
        )
        with self.assertRaises(ConnectorError) as immutable:
            connector.register(
                conflicting,
                _context(scope, "replace-legacy-mounted-taskset"),
            )
        self.assertEqual(immutable.exception.code, "taskset_immutable")

    def test_recover_staging_waits_for_an_active_registration(self):
        bundle, _, scope = _new_bundle(self)
        connector = bundle.connectors.tasksets
        uploaded = taskset_bundle(bundle.tasksets.taskset.directory)
        materialized = threading.Event()
        release = threading.Event()
        recovery_started = threading.Event()
        recovered = threading.Event()
        real_materialize = local_connectors._materialize_taskset_bundle
        result = []
        failures = []

        def block_after_materializing(*args, **kwargs):
            real_materialize(*args, **kwargs)
            materialized.set()
            if not release.wait(5):
                raise AssertionError("registration was not released")

        def register():
            try:
                result.append(
                    connector.register(
                        uploaded,
                        _context(scope, "register-during-recovery"),
                    )
                )
            except Exception as error:
                failures.append(error)

        def recover():
            recovery_started.set()
            connector.recover_staging()
            recovered.set()

        with mock.patch.object(
            local_connectors,
            "_materialize_taskset_bundle",
            side_effect=block_after_materializing,
        ):
            registration = threading.Thread(target=register)
            registration.start()
            self.assertTrue(materialized.wait(5))
            recovery = threading.Thread(target=recover)
            recovery.start()
            self.assertTrue(recovery_started.wait(5))
            time.sleep(0.1)
            self.assertFalse(recovered.is_set())
            release.set()
            registration.join(5)
            recovery.join(5)

        self.assertEqual(failures, [])
        self.assertEqual(len(result), 1)
        self.assertTrue(recovered.is_set())
        self.assertEqual(
            connector.resolve(
                result[0].reference,
                _context(scope, "resolve-registration-after-recovery"),
            ).digest,
            result[0].digest,
        )

    def test_runtime_copy_lifecycle_refuses_reopening_active_inventory(self):
        bundle, _, scope = _new_bundle(self)
        connector = bundle.connectors.privacy
        context = _context(scope, "runtime-copy-lifecycle")
        copy_id = "copy_" + "a" * 32
        registering = {
            "schemaVersion": "replica.runtime-copy/v1",
            "id": copy_id,
            "kind": "taskset",
            "scope": {
                "tenantId": scope.tenant_id,
                "repository": scope.repository,
            },
            "sourceTrainingExportId": "export_contract",
            "sourceTrainingExportDigest": "sha256:" + "d" * 64,
            "permittingGrantIds": ["grant_contract"],
            "permittedPurposes": ["training"],
            "reviewDigests": ["sha256:" + "c" * 64],
            "evidenceDigests": ["sha256:" + "b" * 64],
            "evidenceDigest": "sha256:" + "e" * 64,
            "tasksetDigest": "sha256:" + "f" * 64,
            "runtimeCopyId": "uploaded:taskset:" + "f" * 64,
            "storage": {
                "connector": "LocalTasksetConnector",
                "reference": "uploaded-taskset:" + "f" * 64,
            },
            "createdAt": "2026-11-30T00:00:00Z",
            "promotionState": "not_applicable",
            "useState": "registering",
            "retention": {"mode": "delete_on_withdrawal"},
            "parentRuntimeCopyIds": [],
        }
        connector.put_copy(registering, context)
        connector.tombstone_copy(
            copy_id,
            state="active",
            retention=registering["retention"],
            context=context,
        )

        with self.assertRaises(ConnectorError) as reopened:
            connector.tombstone_copy(
                copy_id,
                state="registering",
                retention=registering["retention"],
                context=context,
            )

        self.assertEqual(reopened.exception.code, "runtime_copy_transition_invalid")
        connector.tombstone_copy(
            copy_id,
            state="deleted",
            retention={"mode": "deleted", "deletedAt": "2026-11-30T00:01:00Z"},
            context=context,
        )
        retried = connector.tombstone_copy(
            copy_id,
            state="registering",
            retention=registering["retention"],
            context=context,
        )
        self.assertEqual(retried["useState"], "registering")

    def test_inference_startup_removes_abandoned_atomic_staging_files(self):
        bundle, state_directory, scope = _new_bundle(self)
        connector = bundle.connectors.inference["fixture"]
        staging = connector.idempotency / f".{'a' * 64}.{'b' * 32}"
        staging.write_text(
            json.dumps(
                {
                    "requestDigest": "sha256:" + "1" * 64,
                    "candidateId": "candidate_abandoned",
                    "createdAt": "2026-11-30T00:00:00Z",
                    "result": {"answer": "staged"},
                }
            ),
            encoding="utf-8",
        )
        bundle.close()

        reopened = create_local_connector_bundle(
            state_directory,
            None,
            {"fixture": _FixtureBackend()},
            scope=scope,
        )
        self.addCleanup(reopened.close)

        self.assertFalse(staging.exists())
        self.assertEqual(
            reopened.connectors.inference["fixture"].list_results(
                _context(scope, "list-recovered-inference")
            ),
            (),
        )

    def test_inference_backends_own_separate_retry_namespaces(self):
        bundle, state_directory, scope = _new_bundle(
            self,
            backends={
                "first": _NamedInferenceBackend("first"),
                "second": _NamedInferenceBackend("second"),
            },
        )
        request = {"questions": {"learning-1": {"type": "noul"}}}
        adapters = []
        for name in ("first", "second"):
            adapter = state_directory / f"candidate_{name}" / "adapter.bin"
            adapter.parent.mkdir()
            adapter.write_bytes(b"same adapter")
            adapters.append(adapter)

        first = bundle.connectors.inference["first"].predict(
            adapters[0],
            request,
            context=_context(scope, "shared-retry-key"),
            credential=None,
        )
        second = bundle.connectors.inference["second"].predict(
            adapters[1],
            request,
            context=_context(scope, "shared-retry-key"),
            credential=None,
        )

        self.assertEqual(first["operationId"], "shared-retry-key")
        self.assertEqual(second["operationId"], "shared-retry-key")
        self.assertEqual(first["backend"], "first")
        self.assertEqual(second["backend"], "second")
        self.assertEqual(
            len(
                bundle.connectors.inference["first"].list_results(
                    _context(scope, "list-first-results")
                )
            ),
            1,
        )
        self.assertEqual(
            len(
                bundle.connectors.inference["second"].list_results(
                    _context(scope, "list-second-results")
                )
            ),
            1,
        )

    def test_inference_retry_key_cannot_cross_candidate_lineage(self):
        bundle, state_directory, scope = _new_bundle(self)
        connector = bundle.connectors.inference["fixture"]
        first = state_directory / "candidate_first" / "adapter.bin"
        second = state_directory / "candidate_second" / "adapter.bin"
        first.parent.mkdir()
        second.parent.mkdir()
        first.write_bytes(b"same adapter")
        second.write_bytes(b"same adapter")
        request = {"questions": {"learning-1": {"type": "noul"}}}

        connector.predict(
            first,
            request,
            context=_context(scope, "lineage-retry"),
            credential=None,
        )
        with self.assertRaises(ConnectorError) as conflict:
            connector.predict(
                second,
                request,
                context=_context(scope, "lineage-retry"),
                credential=None,
            )

        self.assertEqual(conflict.exception.code, "idempotency_conflict")

    def test_inference_result_listing_has_stable_reference_order(self):
        bundle, state_directory, scope = _new_bundle(self)
        connector = bundle.connectors.inference["fixture"]
        adapter = state_directory / "candidate_ordered" / "adapter.bin"
        adapter.parent.mkdir()
        adapter.write_bytes(b"adapter")
        request = {"questions": {"learning-1": {"type": "noul"}}}
        for key in ("later-call", "earlier-call"):
            connector.predict(
                adapter,
                request,
                context=_context(scope, key),
                credential=None,
            )

        references = [
            item["reference"]
            for item in connector.list_results(
                _context(scope, "list-results-in-order")
            )
        ]

        self.assertEqual(references, sorted(references))

    def test_inference_result_listing_leaves_live_atomic_staging_files(self):
        bundle, _, scope = _new_bundle(self)
        connector = bundle.connectors.inference["fixture"]
        staging = connector.idempotency / f".{'a' * 64}.{'b' * 32}"
        staging.write_text("still being written", encoding="utf-8")

        self.assertEqual(
            connector.list_results(_context(scope, "list-with-live-staging")),
            (),
        )
        self.assertTrue(staging.exists())

    def test_deletion_receipt_writes_translate_filesystem_failures(self):
        bundle, _, scope = _new_bundle(self)
        connector = bundle.connectors.privacy
        context = _context(scope, "deletion-filesystem-failure")
        deletion_request = {
            "selectors": {"exportId": "export-one"},
            "requestedBy": "privacy-operator",
            "reason": "withdrawal",
            "retention": None,
        }

        with mock.patch.object(
            local_connectors,
            "_write_immutable",
            side_effect=OSError("disk unavailable"),
        ), self.assertRaises(ConnectorError) as create_failure:
            connector.create_deletion(deletion_request, context)

        self.assertEqual(create_failure.exception.category, "unavailable")
        self.assertTrue(create_failure.exception.retryable)

        receipt = connector.create_deletion(
            deletion_request,
            _context(scope, "deletion-update-failure"),
        )
        with mock.patch.object(
            local_connectors,
            "_write_json_atomic",
            side_effect=OSError("disk unavailable"),
        ), self.assertRaises(ConnectorError) as update_failure:
            connector.update_deletion(
                receipt["id"],
                {**receipt, "state": "pending"},
                expected_version=receipt["version"],
                context=_context(scope, "update-deletion"),
            )

        self.assertEqual(update_failure.exception.category, "unavailable")
        self.assertTrue(update_failure.exception.retryable)

    def test_deletion_retry_binding_survives_receipt_write_failure(self):
        bundle, state_directory, scope = _new_bundle(self)
        connector = bundle.connectors.privacy
        first_request = {
            "selectors": {"exportId": "export-one"},
            "requestedBy": "privacy-operator",
            "reason": "withdrawal",
            "retention": None,
        }
        real_write = local_connectors._write_immutable

        def fail_receipt_after_binding(path, data):
            if path.parent.name == "deletions":
                raise OSError("receipt unavailable after retry binding")
            return real_write(path, data)

        with mock.patch.object(
            local_connectors,
            "_write_immutable",
            side_effect=fail_receipt_after_binding,
        ), self.assertRaises(ConnectorError) as interrupted:
            connector.create_deletion(
                first_request,
                _context(scope, "crash-boundary-retry-key"),
            )

        self.assertEqual(interrupted.exception.code, "deletion_receipt_unavailable")
        bundle.close()
        reopened = create_local_connector_bundle(
            state_directory,
            None,
            {"fixture": _FixtureBackend()},
            scope=scope,
        )
        self.addCleanup(reopened.close)

        with self.assertRaises(ConnectorError) as conflict:
            reopened.connectors.privacy.create_deletion(
                {
                    **first_request,
                    "selectors": {"exportId": "export-two"},
                },
                _context(scope, "crash-boundary-retry-key"),
            )

        self.assertEqual(conflict.exception.code, "idempotency_conflict")

    def test_candidate_delete_removes_staging_left_by_a_failed_put(self):
        bundle, _, scope = _new_bundle(self)
        connector = bundle.connectors.candidates
        candidate = _candidate("staging-cleanup")
        real_write = local_connectors._write_immutable
        real_rmtree = local_connectors.shutil.rmtree

        def fail_descriptor(path, data):
            if path.name == connector.DESCRIPTOR:
                raise OSError("candidate write unavailable")
            return real_write(path, data)

        def fail_staging_cleanup(path, *args, **kwargs):
            if Path(path).name.startswith(f".{candidate.id}."):
                raise OSError("candidate staging cleanup unavailable")
            return real_rmtree(path, *args, **kwargs)

        with mock.patch.object(
            local_connectors,
            "_write_immutable",
            side_effect=fail_descriptor,
        ), mock.patch.object(
            local_connectors.shutil,
            "rmtree",
            side_effect=fail_staging_cleanup,
        ), self.assertRaises(ConnectorError) as failed:
            connector.put(candidate, _context(scope, "failed-candidate-put"))

        self.assertEqual(failed.exception.code, "candidate_staging_unavailable")
        self.assertTrue(
            list(connector.candidates.glob(f".{candidate.id}.*")),
            "the failed put should leave staging for deletion recovery",
        )
        self.assertTrue(
            connector.delete(
                candidate.id,
                _context(scope, "delete-failed-candidate-staging"),
            )
        )
        self.assertEqual(
            list(connector.candidates.glob(f".{candidate.id}.*")),
            [],
        )

    def test_taskset_registration_reports_uncertain_commit_after_retry_write_failure(self):
        bundle, state_directory, scope = _new_bundle(self)
        uploaded = taskset_bundle(bundle.tasksets.taskset.directory)
        real_write = local_connectors._write_immutable

        def fail_retry_record(path, data):
            if path.parent.name == ".idempotency":
                raise OSError("retry storage unavailable")
            return real_write(path, data)

        with mock.patch.object(
            local_connectors,
            "_write_immutable",
            side_effect=fail_retry_record,
        ), self.assertRaises(ConnectorError) as uncertain:
            bundle.connectors.tasksets.register(
                uploaded,
                _context(scope, "uncertain-taskset-registration"),
            )

        self.assertEqual(
            uncertain.exception.code,
            "taskset_registration_unavailable",
        )
        self.assertTrue(
            (
                state_directory
                / "tasksets"
                / bundle.taskset_digest.value
            ).is_dir()
        )

    def test_pickled_inference_connector_recreates_its_process_local_lock(self):
        backend = _CountingInferenceBackend()
        bundle, state_directory, scope = _new_bundle(
            self, backends={"fixture": backend}
        )
        restored = pickle.loads(pickle.dumps(bundle.connectors.inference["fixture"]))
        adapter = state_directory / "adapter.bin"
        adapter.write_bytes(b"adapter")
        context = _context(scope, "pickled-inference")
        request = {"questions": {"learning-1": {"type": "noul"}}}

        with ThreadPoolExecutor(max_workers=2) as executor:
            results = tuple(
                executor.map(
                    lambda _: restored.predict(
                        adapter,
                        request,
                        context=context,
                        credential=None,
                    ),
                    range(2),
                )
            )

        self.assertEqual(
            results,
            (
                {"operationId": "pickled-inference"},
                {"operationId": "pickled-inference"},
            ),
        )
        self.assertEqual(restored.backend.calls, 1)
        with self.assertRaises(ConnectorError) as conflict:
            restored.predict(
                adapter,
                {"questions": {"learning-2": {"type": "noul"}}},
                context=context,
                credential=None,
            )
        self.assertEqual(conflict.exception.code, "idempotency_conflict")

    def test_identical_mounted_upload_persists_and_repairs_its_stored_copy(self):
        bundle, state_directory, scope = _new_bundle(self)
        startup_directory = bundle.tasksets.taskset.directory
        uploaded = taskset_bundle(startup_directory)
        registered = bundle.connectors.tasksets.register(
            uploaded,
            _context(scope, "register-taskset"),
        )
        self.assertNotEqual(registered.reference, "")
        stored = state_directory / "tasksets" / registered.digest.value
        self.assertTrue(stored.is_dir())

        shutil.rmtree(stored)
        repaired = bundle.connectors.tasksets.register(
            uploaded,
            _context(scope, "register-taskset"),
        )
        self.assertEqual(repaired, registered)
        self.assertTrue(stored.is_dir())
        bundle.close()

        reopened = create_local_connector_bundle(
            state_directory,
            None,
            {"fixture": _FixtureBackend()},
            scope=scope,
        )
        self.addCleanup(reopened.close)

        resolved = reopened.connectors.tasksets.resolve(
            registered.reference,
            _context(scope, "resolve-registered-taskset"),
        )
        self.assertEqual(resolved.digest, registered.digest)
        self.assertEqual(
            [task.id for task in resolved.taskset.tasks],
            [task.id for task in registered.taskset.tasks],
        )

    def test_refuses_to_mint_credentials_for_another_scope(self):
        bundle, _, scope = _new_bundle(self)

        with self.assertRaises(ConnectorError) as refused:
            bundle.connectors.credentials.acquire(
                "training",
                _context(
                    RuntimeScope("another-tenant", scope.repository),
                    "cross-scope-credential",
                ),
            )

        self.assertEqual(refused.exception.category, "unauthorized")

    def test_refuses_identifiers_that_escape_private_storage(self):
        bundle, state_directory, scope = _new_bundle(self)
        context = _context(scope, "unsafe-identifiers")

        with self.assertRaises(ConnectorError) as job_error:
            bundle.connectors.jobs.create(
                "../escaped",
                {"state": "queued"},
                context,
            )
        with self.assertRaises(ConnectorError) as candidate_error:
            bundle.connectors.candidates.put(
                Candidate(
                    id="../escaped",
                    digest=_digest(b"candidate"),
                    manifest={"name": "escaped"},
                    artifacts=(
                        Artifact(
                            digest=_digest(b"artifact"),
                            media_type="application/octet-stream",
                            data=b"artifact",
                        ),
                    ),
                ),
                context,
            )

        self.assertEqual(job_error.exception.category, "invalid_input")
        self.assertEqual(candidate_error.exception.category, "invalid_input")
        self.assertFalse((state_directory / "escaped.json").exists())
        self.assertFalse((state_directory / "escaped").exists())

    def test_lists_every_valid_local_job_identifier(self):
        bundle, _, scope = _new_bundle(self)
        context = _context(scope, "list-job")
        created = bundle.connectors.jobs.create(
            "custom-job",
            {"state": "queued"},
            context,
        )

        self.assertIn(
            created,
            bundle.connectors.jobs.list(("queued",), context),
        )

    def test_completes_metadata_after_an_interrupted_artifact_write(self):
        bundle, state_directory, scope = _new_bundle(self)
        artifact = Artifact(
            digest=_digest(b"recoverable"),
            media_type="application/octet-stream",
            data=b"recoverable",
            metadata={"purpose": "test"},
        )
        data_path = (
            state_directory
            / "artifacts"
            / "sha256"
            / artifact.digest.value[:2]
            / artifact.digest.value
        )
        data_path.parent.mkdir(parents=True)
        data_path.write_bytes(artifact.data)

        stored = bundle.connectors.artifacts.put(
            artifact,
            _context(scope, "recover-artifact"),
        )

        self.assertEqual(stored, artifact)
        self.assertEqual(
            bundle.connectors.artifacts.get(
                artifact.digest,
                _context(scope, "read-recovered-artifact"),
            ),
            artifact,
        )

    def test_rejects_non_finite_lease_lifetimes_without_writing_a_lease(self):
        bundle, state_directory, scope = _new_bundle(self)
        context = _context(scope, "lease-lifetime")
        bundle.connectors.jobs.create("job_infinite", {"state": "queued"}, context)

        with self.assertRaises(ConnectorError) as invalid:
            bundle.connectors.jobs.acquire(
                "job_infinite",
                ttl_seconds=float("inf"),
                context=context,
            )

        self.assertEqual(invalid.exception.category, "invalid_input")
        self.assertFalse(
            (state_directory / "jobs" / ".leases" / "job_infinite.json").exists()
        )

    def test_accepts_an_identical_candidate_with_list_artifacts(self):
        bundle, _, scope = _new_bundle(self)
        context = _context(scope, "candidate-list")
        original = _candidate("list")
        candidate = Candidate(
            original.id,
            original.digest,
            original.manifest,
            list(original.artifacts),
        )

        bundle.connectors.candidates.put(candidate, context)
        retried = bundle.connectors.candidates.put(candidate, context)

        self.assertEqual(tuple(retried.artifacts), tuple(candidate.artifacts))

    def test_refuses_to_rebind_existing_state_to_another_scope(self):
        bundle, state_directory, scope = _new_bundle(self)
        taskset_directory = bundle.tasksets.taskset.directory
        bundle.close()

        with self.assertRaises(ConnectorError) as conflict:
            create_local_connector_bundle(
                state_directory,
                taskset_directory,
                {"fixture": _FixtureBackend()},
                scope=RuntimeScope("another-tenant", scope.repository),
            )

        self.assertEqual(conflict.exception.category, "conflict")

    def test_reads_existing_single_node_state_and_adds_connector_metadata(self):
        taskset_directory = write_taskset(
            self,
            [
                make_task(1, answer=True),
                make_task(2, split="test", answer=True),
            ],
        )
        state_directory = (
            taskset_directory.parent / f"{taskset_directory.name}-legacy-state"
        )
        self.addCleanup(shutil.rmtree, state_directory, True)
        candidate_directory = state_directory / "candidates" / "candidate_legacy"
        candidate_directory.mkdir(parents=True)
        (candidate_directory / "adapter.json").write_text(
            '{"probabilities":{}}\n',
            encoding="utf-8",
        )
        (candidate_directory / "evaluation.json").write_text(
            '{"tasksetDigest":"sha256:legacy"}\n',
            encoding="utf-8",
        )
        (candidate_directory / "manifest.json").write_text(
            json.dumps(
                {
                    "id": "candidate_legacy",
                    "adapter": {"file": "adapter.json"},
                }
            ),
            encoding="utf-8",
        )
        jobs = state_directory / "jobs"
        jobs.mkdir()
        (jobs / "job_legacy.json").write_text(
            '{"id":"job_legacy","state":"succeeded"}\n',
            encoding="utf-8",
        )
        promotions = state_directory / "promotions"
        promotions.mkdir()
        promotion = {
            "schemaVersion": "replica.decision-promotion/v1",
            "generation": 1,
            "candidateId": "candidate_legacy",
            "previousCandidateId": None,
            "operation": "promote",
            "promotedBy": "legacy-operator",
            "promotedAt": "2026-11-10T00:00:00.000000Z",
        }
        promotion_bytes = (
            json.dumps(promotion, sort_keys=True, separators=(",", ":")) + "\n"
        )
        (promotions / "00000001.json").write_text(promotion_bytes, encoding="utf-8")
        (state_directory / "promotion.json").write_text(
            promotion_bytes,
            encoding="utf-8",
        )
        scope = RuntimeScope("tenant-one", "github/example")

        bundle = create_local_connector_bundle(
            state_directory,
            taskset_directory,
            {"fixture": _FixtureBackend()},
            scope=scope,
        )
        self.addCleanup(bundle.close)

        job = bundle.connectors.jobs.get("job_legacy", _context(scope, "legacy-job"))
        candidate = bundle.connectors.candidates.get(
            "candidate_legacy",
            _context(scope, "legacy-candidate"),
        )
        current = bundle.connectors.candidates.current(
            _context(scope, "legacy-promotion")
        )
        self.assertEqual(job["version"], 1)
        self.assertEqual(
            {artifact.metadata["name"] for artifact in candidate.artifacts},
            {"adapter.json", "evaluation.json"},
        )
        self.assertEqual(current.owner, RuntimeOwner("human", "legacy-operator"))
        self.assertTrue((candidate_directory / ".candidate.json").is_file())
        self.assertTrue((state_directory / ".scope.json").is_file())

    def test_serializes_concurrent_legacy_candidate_migration(self):
        taskset_directory = write_taskset(
            self,
            [
                make_task(1, answer=True),
                make_task(2, split="test", answer=True),
            ],
        )
        state_directory = taskset_directory.parent / "concurrent-legacy-state"
        self.addCleanup(shutil.rmtree, state_directory, True)
        candidate_directory = state_directory / "candidates" / "candidate_legacy"
        candidate_directory.mkdir(parents=True)
        (candidate_directory / "adapter.json").write_text(
            '{"probabilities":{}}\n',
            encoding="utf-8",
        )
        (candidate_directory / "evaluation.json").write_text(
            '{"tasksetDigest":"sha256:legacy"}\n',
            encoding="utf-8",
        )
        (candidate_directory / "manifest.json").write_text(
            '{"id":"candidate_legacy","adapter":{"file":"adapter.json"}}\n',
            encoding="utf-8",
        )
        scope = RuntimeScope("tenant-one", "github/example")
        bundle = create_local_connector_bundle(
            state_directory,
            taskset_directory,
            {"fixture": _FixtureBackend()},
            scope=scope,
        )
        self.addCleanup(bundle.close)

        with ThreadPoolExecutor(max_workers=2) as executor:
            results = tuple(
                executor.map(
                    lambda operation: bundle.connectors.candidates.get(
                        "candidate_legacy",
                        _context(scope, operation),
                    ),
                    ("legacy-one", "legacy-two"),
                )
            )

        self.assertEqual(results[0], results[1])

    def test_recovers_scoped_state_and_usage_after_restart(self):
        bundle, state_directory, scope = _new_bundle(self)
        context = _context(scope, "persist")
        artifact = Artifact(
            digest=_digest(b"private artifact"),
            media_type="application/octet-stream",
            data=b"private artifact",
            metadata={"purpose": "test"},
        )
        bundle.connectors.artifacts.put(artifact, context)
        created = bundle.connectors.jobs.create(
            "job_restart",
            {"state": "queued", "backend": "fixture"},
            context,
        )
        lease = bundle.connectors.jobs.acquire(
            "job_restart",
            ttl_seconds=30,
            context=context,
        )
        running = bundle.connectors.jobs.update(
            "job_restart",
            {"state": "running", "backend": "fixture"},
            expected_version=created["version"],
            lease=lease,
            context=context,
        )
        candidate = bundle.connectors.candidates.put(_candidate("restart"), context)
        promotion = bundle.connectors.candidates.promote(
            candidate.id,
            expected_generation=0,
            operation="promote",
            context=context,
        )
        usage = Usage(
            operation_id=context.operation_id,
            scope=scope,
            connector="fixture",
            kind="training_updates",
            quantity=2,
            unit="updates",
            cost=0.02,
            currency="USD",
        )
        bundle.connectors.observability.record(usage, context)
        reference = bundle.taskset_reference
        taskset_directory = bundle.tasksets.taskset.directory
        with self.assertRaises(ConnectorError) as in_use:
            create_local_connector_bundle(
                state_directory,
                taskset_directory,
                {"fixture": _FixtureBackend()},
                scope=scope,
            )
        self.assertEqual(in_use.exception.category, "conflict")
        bundle.close()

        reopened = create_local_connector_bundle(
            state_directory,
            taskset_directory,
            {"fixture": _FixtureBackend()},
            scope=scope,
        )
        self.addCleanup(reopened.close)

        self.assertEqual(
            reopened.connectors.tasksets.resolve(
                reference, _context(scope, "resolve")
            ).reference,
            reference,
        )
        self.assertEqual(
            reopened.connectors.artifacts.get(
                artifact.digest, _context(scope, "artifact")
            ),
            artifact,
        )
        self.assertEqual(
            reopened.connectors.jobs.get("job_restart", _context(scope, "job")),
            running,
        )
        self.assertEqual(
            reopened.connectors.candidates.get(
                candidate.id, _context(scope, "candidate")
            ),
            candidate,
        )
        self.assertEqual(
            reopened.connectors.candidates.current(_context(scope, "promotion")),
            promotion,
        )
        self.assertEqual(reopened.observability.records(), (usage,))

    def test_promotion_cas_and_exact_retry_survive_restart_without_rewriting_history(self):
        bundle, state_directory, scope = _new_bundle(self)
        taskset_directory = bundle.tasksets.taskset.directory
        first = bundle.connectors.candidates.put(
            _candidate("cas-first"),
            _context(scope, "store-cas-first"),
        )
        second = bundle.connectors.candidates.put(
            _candidate("cas-second"),
            _context(scope, "store-cas-second"),
        )
        first_context = _context(scope, "promote-cas-first")
        generation_one = bundle.connectors.candidates.promote(
            first.id,
            expected_generation=0,
            operation="promote",
            context=first_context,
        )
        generation_two = bundle.connectors.candidates.promote(
            second.id,
            expected_generation=1,
            operation="promote",
            context=_context(scope, "promote-cas-second"),
        )
        history_before = tuple(
            path.read_bytes()
            for path in sorted((state_directory / "promotions").glob("*.json"))
        )
        pointer_before = (state_directory / "promotion.json").read_bytes()

        with self.assertRaises(ConnectorError) as stale:
            bundle.connectors.candidates.promote(
                "candidate_missing",
                expected_generation=0,
                operation="promote",
                context=_context(scope, "stale-cas-promotion"),
            )
        repeated = bundle.connectors.candidates.promote(
            first.id,
            expected_generation=0,
            operation="promote",
            context=first_context,
        )

        self.assertEqual(stale.exception.code, "promotion_generation_conflict")
        self.assertEqual(repeated, generation_one)
        self.assertEqual(
            tuple(
                path.read_bytes()
                for path in sorted((state_directory / "promotions").glob("*.json"))
            ),
            history_before,
        )
        self.assertEqual((state_directory / "promotion.json").read_bytes(), pointer_before)
        bundle.close()

        reopened = create_local_connector_bundle(
            state_directory,
            taskset_directory,
            {"fixture": _FixtureBackend()},
            scope=scope,
        )
        self.addCleanup(reopened.close)
        self.assertEqual(
            reopened.connectors.candidates.current(
                _context(scope, "current-after-cas-restart")
            ),
            generation_two,
        )

    def test_restart_recovers_idempotent_promotion_before_another_claims_its_generation(self):
        bundle, state_directory, scope = _new_bundle(self)
        taskset_directory = bundle.tasksets.taskset.directory
        first = bundle.connectors.candidates.put(
            _candidate("pending-first"),
            _context(scope, "store-pending-first"),
        )
        second = bundle.connectors.candidates.put(
            _candidate("pending-second"),
            _context(scope, "store-pending-second"),
        )
        first_context = _context(scope, "pending-promotion")

        with mock.patch.object(
            bundle.connectors.candidates,
            "_write_promotion_record",
            side_effect=OSError("crashed before promotion history"),
        ):
            with self.assertRaises(OSError):
                bundle.connectors.candidates.promote(
                    first.id,
                    expected_generation=0,
                    operation="promote",
                    context=first_context,
                )

        self.assertEqual(
            tuple((state_directory / "promotions").glob("*.json")),
            (),
        )
        self.assertFalse((state_directory / "promotion.json").exists())
        bundle.close()

        reopened = create_local_connector_bundle(
            state_directory,
            taskset_directory,
            {"fixture": _FixtureBackend()},
            scope=scope,
        )
        self.addCleanup(reopened.close)

        with self.assertRaises(ConnectorError) as competing:
            reopened.connectors.candidates.promote(
                second.id,
                expected_generation=0,
                operation="promote",
                context=_context(scope, "competing-promotion"),
            )
        retried = reopened.connectors.candidates.promote(
            first.id,
            expected_generation=0,
            operation="promote",
            context=first_context,
        )

        self.assertEqual(competing.exception.code, "promotion_generation_conflict")
        self.assertEqual(retried.candidate_id, first.id)
        self.assertEqual(retried.generation, 1)
        self.assertEqual(
            reopened.connectors.candidates.current(
                _context(scope, "current-pending-promotion")
            ),
            retried,
        )
        self.assertEqual(
            [
                json.loads(path.read_text(encoding="utf-8"))["candidateId"]
                for path in sorted((state_directory / "promotions").glob("*.json"))
            ],
            [first.id],
        )

    def test_hard_budget_violation_returns_authoritative_usage_for_runtime_enforcement(self):
        bundle, _, scope = _new_bundle(
            self,
            backends={"over-budget": _OverBudgetBackend()},
        )
        context = _context(
            scope,
            "over-budget-training",
            max_credits=1,
            budget_mode="hard",
        )
        connector = bundle.connectors.training["over-budget"]
        credential = bundle.connectors.credentials.acquire("training", context)

        result = connector.train(
            bundle.tasksets.taskset,
            bundle.state_directory / "work",
            max_updates=4,
            context=context,
            credential=credential,
        )

        self.assertEqual(result.usage[0].quantity, 2)
        self.assertEqual(result.usage[0].unit, "credits")
        self.assertEqual(bundle.observability.records(), ())

    def test_preserves_backend_reported_credit_usage_without_double_counting(self):
        scope = RuntimeScope("tenant-one", "github/example")
        context = _context(
            scope,
            "authoritative-usage",
            max_credits=2,
            budget_mode="hard",
        )
        reported = Usage(
            context.operation_id,
            context.scope,
            "fixture",
            "training_credits",
            2,
            "credits",
            0,
            "USD",
            {},
            "backend",
        )
        bundle, _, _ = _new_bundle(
            self,
            scope=scope,
            backends={"fixture": _AuthoritativeUsageBackend((reported,))},
        )

        result = bundle.connectors.training["fixture"].train(
            bundle.tasksets.taskset,
            bundle.state_directory / "work",
            max_updates=2,
            context=context,
            credential=bundle.connectors.credentials.acquire("training", context),
        )

        self.assertEqual(result.usage, (reported,))

    def test_keeps_scoped_files_private_and_detects_artifact_tampering(self):
        bundle, state_directory, scope = _new_bundle(self)
        artifact = Artifact(
            digest=_digest(b"tamper target"),
            media_type="application/octet-stream",
            data=b"tamper target",
        )
        bundle.connectors.artifacts.put(artifact, _context(scope, "store"))

        paths = tuple(state_directory.rglob("*"))
        self.assertTrue(paths)
        self.assertFalse(
            any(
                scope.tenant_id in path.relative_to(state_directory).as_posix()
                or scope.repository in path.relative_to(state_directory).as_posix()
                for path in paths
            )
        )
        for path in (state_directory, *paths):
            mode = path.stat().st_mode
            self.assertEqual(mode & 0o077, 0, path)

        matches = [
            path
            for path in paths
            if path.is_file() and path.name == artifact.digest.value
        ]
        self.assertEqual(len(matches), 1)
        os.chmod(matches[0], 0o600)
        matches[0].write_bytes(b"changed")

        with self.assertRaises(ConnectorError) as damaged:
            bundle.connectors.artifacts.get(
                artifact.digest, _context(scope, "read-tampered")
            )

        self.assertEqual(damaged.exception.category, "integrity")

    def test_detects_candidate_manifest_tampering(self):
        bundle, state_directory, scope = _new_bundle(self)
        candidate = bundle.connectors.candidates.put(
            _candidate("tampered"), _context(scope, "candidate")
        )
        manifest_path = state_directory / "candidates" / candidate.id / "manifest.json"
        os.chmod(manifest_path, 0o600)
        manifest_path.write_text('{"name":"changed"}\n', encoding="utf-8")

        with self.assertRaises(ConnectorError) as candidate_damaged:
            bundle.connectors.candidates.get(
                candidate.id, _context(scope, "read-candidate")
            )

        self.assertEqual(candidate_damaged.exception.category, "integrity")

    def test_classifies_malformed_candidate_artifact_metadata_as_integrity_damage(self):
        bundle, state_directory, scope = _new_bundle(self)
        candidate = bundle.connectors.candidates.put(
            _candidate("malformed"), _context(scope, "candidate")
        )
        descriptor_path = (
            state_directory / "candidates" / candidate.id / ".candidate.json"
        )
        descriptor = json.loads(descriptor_path.read_text(encoding="utf-8"))
        descriptor["artifacts"][0]["mediaType"] = 7
        os.chmod(descriptor_path, 0o600)
        descriptor_path.write_text(json.dumps(descriptor), encoding="utf-8")

        with self.assertRaises(ConnectorError) as candidate_damaged:
            bundle.connectors.candidates.get(
                candidate.id, _context(scope, "read-malformed-candidate")
            )

        self.assertEqual(candidate_damaged.exception.category, "integrity")

    def test_detects_coherent_candidate_content_replacement(self):
        bundle, state_directory, scope = _new_bundle(self)
        candidate = bundle.connectors.candidates.put(
            _candidate("coherent"), _context(scope, "candidate")
        )
        directory = state_directory / "candidates" / candidate.id
        descriptor_path = directory / ".candidate.json"
        descriptor = json.loads(descriptor_path.read_text(encoding="utf-8"))
        manifest = {"name": "changed", "artifact": str(_digest(b"changed"))}
        artifact = descriptor["artifacts"][0]
        artifact_path = directory / artifact["name"]
        os.chmod(artifact_path, 0o600)
        artifact_path.write_bytes(b"changed")
        artifact["digest"] = str(_digest(b"changed"))
        manifest_path = directory / "manifest.json"
        os.chmod(manifest_path, 0o600)
        manifest_path.write_text(
            json.dumps(manifest, sort_keys=True, separators=(",", ":")) + "\n",
            encoding="utf-8",
        )
        descriptor["manifestDigest"] = str(
            _digest(
                (
                    json.dumps(manifest, sort_keys=True, separators=(",", ":"))
                    + "\n"
                ).encode()
            )
        )
        os.chmod(descriptor_path, 0o600)
        descriptor_path.write_text(
            json.dumps(descriptor, sort_keys=True, separators=(",", ":")) + "\n",
            encoding="utf-8",
        )

        with self.assertRaises(ConnectorError) as candidate_damaged:
            bundle.connectors.candidates.get(
                candidate.id,
                _context(scope, "read-replaced-candidate"),
            )

        self.assertEqual(candidate_damaged.exception.category, "integrity")

    def test_recovers_a_complete_promotion_generation_after_pointer_write_loss(self):
        bundle, state_directory, scope = _new_bundle(self)
        taskset_directory = bundle.tasksets.taskset.directory
        first = bundle.connectors.candidates.put(
            _candidate("first"), _context(scope, "first-candidate")
        )
        second = bundle.connectors.candidates.put(
            _candidate("second"), _context(scope, "second-candidate")
        )
        first_promotion = bundle.connectors.candidates.promote(
            first.id,
            expected_generation=0,
            operation="promote",
            context=_context(scope, "first-promotion"),
        )
        second_promotion = bundle.connectors.candidates.promote(
            second.id,
            expected_generation=1,
            operation="promote",
            context=_context(scope, "second-promotion"),
        )
        bundle.close()
        pointer = state_directory / "promotion.json"
        os.chmod(pointer, 0o600)
        pointer.write_bytes(
            (state_directory / "promotions" / "00000001.json").read_bytes()
        )

        reopened = create_local_connector_bundle(
            state_directory,
            taskset_directory,
            {"fixture": _FixtureBackend()},
            scope=scope,
        )
        self.addCleanup(reopened.close)

        self.assertEqual(
            reopened.connectors.candidates.current(
                _context(scope, "recovered-promotion")
            ),
            second_promotion,
        )
        self.assertNotEqual(first_promotion, second_promotion)


if __name__ == "__main__":
    unittest.main()
