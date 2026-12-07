"""Customer-operated training, promotion, and inference for Replica decision models.

The runtime keeps orchestration separate from model code. A backend trains one bounded job,
returns an adapter and evaluation reports, and answers requests with that adapter. The local
runtime owns durable job state, immutable candidates, and the explicit promotion pointer.
"""

from __future__ import annotations

import hashlib
import base64
import binascii
import importlib.metadata
import importlib.util
import json
import math
import multiprocessing
import os
import pickle
import re
import shutil
import threading
import time
import uuid
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping, Protocol

from .connectors import (
    Artifact,
    Cancellation,
    Candidate,
    ConnectorError,
    ContentDigest,
    Credential,
    CredentialConnector,
    InferenceConnector,
    ObservabilityConnector,
    OperationContext,
    RuntimeOwner,
    RuntimeScope,
    TasksetArtifact,
    TasksetBundle,
    TasksetImage,
    TrainingConnector,
    TrainingResult,
    Usage,
    check_context,
)
from .evaluate import EvaluationError, evaluate
from .local_connectors import (
    LocalConnectorBundle,
    create_local_connector_bundle,
    taskset_digest,
)
from .taskset import MAX_IMAGE_BYTES, Taskset, load_taskset

JOB_SCHEMA = "replica.decision-training-job/v1"
CANDIDATE_SCHEMA = "replica.decision-candidate/v1"
CANDIDATE_REPORT_SCHEMA = "replica.decision-candidate-evaluation/v1"
INFERENCE_SCHEMA = "replica.decision-evaluation-response/v1"
TASKSET_UPLOAD_SCHEMA = "replica.decision-taskset-upload/v1"
DISCLOSURE_SCHEMA = "replica.runtime-copy-disclosure/v1"
DELETION_RECEIPT_SCHEMA = "replica.runtime-deletion-receipt/v1"
RUNTIME_COPY_SCHEMA = "replica.runtime-copy/v1"
MIN_UPDATES = 1
MAX_UPDATES = 100_000
MIN_SECONDS = 1
MAX_SECONDS = 86_400
MIN_CREDITS = 1
MAX_CREDITS = 1_000_000
BUDGET_MODES = ("hard", "unmetered_local")
ENVIRONMENTS = ("development", "test", "production")
TASKSET_CACHE_LIMIT = 2
DELETION_RECEIPT_DETAIL_LIMIT = 100
_QUESTION_KEY = re.compile(r"^[A-Za-z0-9_]{1,64}$")


class RuntimeFailure(ValueError):
    """A runtime request failed. code and status are safe to return through the HTTP service."""

    def __init__(self, code: str, message: str, status: int = 400):
        super().__init__(message)
        self.code = code
        self.status = status


@dataclass
class _LifecycleOperation:
    kind: str
    cancellation: Cancellation
    phase: str
    taskset_digest: str | None = None
    provenance: Mapping[str, Any] | None = None


class _Lifecycle:
    """Keep live operation and private-work state behind one runtime lock."""

    def __init__(self, lock: threading.RLock):
        self._lock = lock
        self._operations: dict[str, _LifecycleOperation] = {}

    def register(
        self,
        operation_id: str,
        *,
        kind: str,
        cancellation: Cancellation,
        phase: str,
        taskset_digest: str | None = None,
        provenance: Mapping[str, Any] | None = None,
    ) -> None:
        with self._lock:
            self._operations[operation_id] = _LifecycleOperation(
                kind,
                cancellation,
                phase,
                taskset_digest,
                dict(provenance) if provenance is not None else None,
            )

    def operation(self, operation_id: str) -> _LifecycleOperation | None:
        with self._lock:
            return self._operations.get(operation_id)

    def set_phase(self, operation_id: str, phase: str) -> None:
        with self._lock:
            operation = self._operations.get(operation_id)
            if operation is not None:
                operation.phase = phase

    def finish(self, operation_id: str) -> None:
        with self._lock:
            self._operations.pop(operation_id, None)

    def cancel(self, operation_id: str) -> None:
        with self._lock:
            operation = self._operations.get(operation_id)
            if operation is not None:
                operation.cancellation.cancel()

    def matching(
        self,
        selectors: Mapping[str, str],
        taskset_digests: set[str],
    ) -> tuple[tuple[str, _LifecycleOperation], ...]:
        with self._lock:
            return tuple(
                (operation_id, operation)
                for operation_id, operation in self._operations.items()
                if (
                    operation.taskset_digest in taskset_digests
                    or (
                        operation.provenance is not None
                        and _selectors_match_provenance(
                            selectors, operation.provenance
                        )
                    )
                )
            )

    def recovery_needed(self) -> bool:
        with self._lock:
            return any(
                operation.phase == "cleanup_failed"
                for operation in self._operations.values()
            )

    def has_kind(self, kind: str) -> bool:
        with self._lock:
            return any(
                operation.kind == kind
                for operation in self._operations.values()
            )

    def cleanup_failed(self) -> tuple[str, ...]:
        with self._lock:
            return tuple(
                operation_id
                for operation_id, operation in self._operations.items()
                if operation.phase == "cleanup_failed"
            )


class TrainingBackend(Protocol):
    """Compatibility seam for the single-node fixture backend."""

    name: str
    production_eligible: bool

    def train(
        self,
        taskset: Taskset,
        work_directory: Path,
        *,
        max_updates: int,
        deadline: float,
    ) -> TrainingResult: ...

    def predict(
        self, adapter: Path, request: Mapping[str, Any], *, timeout_seconds: float
    ) -> Mapping[str, Any]: ...


class FixtureBackend:
    """A deterministic readout for tests, demos, and operator practice without model downloads."""

    name = "fixture"
    production_eligible = False
    supports_hard_credit_budget = True

    def train(
        self,
        taskset: Taskset,
        work_directory: Path,
        *,
        max_updates: int,
        deadline: float,
    ) -> TrainingResult:
        del work_directory
        counts: dict[str, list[int]] = {}
        for task in taskset.by_split["train"]:
            _check_deadline(deadline)
            for key, label in task.labels.items():
                if task.questions[key].type != "noul":
                    continue
                totals = counts.setdefault(key, [0, 0])
                totals[0] += int(bool(label))
                totals[1] += 1
        if not counts:
            raise RuntimeFailure(
                "training_data_missing",
                "The taskset's train split has no labeled yes-or-no questions.",
            )
        # Updates control how far the fixture readout moves from the released 50% baseline. Eight
        # updates fit the observed training frequency exactly, which makes the demo's gain and
        # calibration evidence easy to inspect while keeping shorter jobs meaningfully bounded.
        strength = min(1.0, max_updates / 8.0)
        probabilities = {
            key: 0.5 + strength * ((yes / total) - 0.5)
            for key, (yes, total) in sorted(counts.items())
        }
        adapter = {
            "schemaVersion": "replica.decision-fixture-readout/v1",
            "updates": max_updates,
            "probabilities": probabilities,
        }
        _check_deadline(deadline)
        baseline = _evaluate_fixture(taskset, {})
        _check_deadline(deadline)
        candidate = _evaluate_fixture(taskset, probabilities)
        _check_deadline(deadline)
        return TrainingResult(
            adapter_name="adapter.json",
            adapter=_json_bytes(adapter),
            baseline_report=baseline,
            candidate_report=candidate,
            metadata={"kind": "deterministic-fixture", "updates": max_updates},
            updates_completed=max_updates,
        )

    def predict(
        self, adapter: Path, request: Mapping[str, Any], *, timeout_seconds: float
    ) -> Mapping[str, Any]:
        del timeout_seconds
        try:
            data = _read_json(adapter)
            probabilities = data["probabilities"]
        except (OSError, KeyError, ValueError, TypeError):
            raise RuntimeFailure(
                "candidate_damaged", f"Candidate adapter {adapter} is not valid fixture data.", 500
            ) from None
        return _fixture_answers(request["questions"], probabilities)


class LocalRuntime:
    """Durable local jobs, immutable candidates, one promotion pointer, and inference."""

    def __init__(
        self,
        state_directory: str | os.PathLike[str],
        taskset_directory: str | os.PathLike[str] | None,
        backends: Mapping[str, TrainingBackend] | None = None,
        *,
        environment: str = "development",
        scope: RuntimeScope | None = None,
        credentials: CredentialConnector | None = None,
        observability: ObservabilityConnector | None = None,
    ):
        if environment not in ENVIRONMENTS:
            raise RuntimeFailure(
                "environment_invalid",
                f"Environment must be one of {', '.join(ENVIRONMENTS)}.",
            )
        self.environment = environment
        self.scope = scope or RuntimeScope("local", "local/runtime")
        self.backends = dict({"fixture": FixtureBackend()} if backends is None else backends)
        if not self.backends:
            raise RuntimeFailure("backend_missing", "Configure at least one training backend.")
        try:
            self.local_connectors: LocalConnectorBundle = create_local_connector_bundle(
                state_directory,
                taskset_directory,
                self.backends,
                scope=self.scope,
                credentials=credentials,
                observability=observability,
            )
        except ConnectorError as error:
            raise _runtime_connector_failure(error) from None
        self.state_directory = self.local_connectors.state_directory
        self.connectors = self.local_connectors.connectors
        self.credentials = self.connectors.credentials
        self.observability = self.connectors.observability
        self.training_connectors = dict(self.connectors.training)
        self.inference_connectors = dict(self.connectors.inference)
        self._inference_capacity = {
            name: threading.BoundedSemaphore(limit)
            for name, connector in self.inference_connectors.items()
            if isinstance(
                limit := getattr(connector, "max_concurrent_inference", None),
                int,
            )
            and limit > 0
        }
        self._lock = threading.RLock()
        self._lifecycle = _Lifecycle(self._lock)
        self._inference_idempotency_locks: dict[
            str, tuple[threading.Lock, int]
        ] = {}
        self._revoked_selectors: list[Mapping[str, str]] = []
        self._privacy_recovery_error: ConnectorError | None = None
        self._tasksets: OrderedDict[str, TasksetArtifact] = OrderedDict()
        self._verified_taskset_directories: dict[str, Path] = {}
        try:
            self._load_revocation_index()
            self.taskset = None
            self.taskset_digest = None
            if self.local_connectors.taskset_reference is not None:
                resolved = self.connectors.tasksets.resolve(
                    self.local_connectors.taskset_reference,
                    self._operation_context(
                        f"taskset_{uuid.uuid4().hex}",
                        max_seconds=30,
                        owner=RuntimeOwner("service", "decision-runtime"),
                    ),
                )
                self.taskset = resolved.taskset
                self.taskset_digest = str(resolved.digest)
                self._record_taskset_copy(
                    resolved,
                    self._operation_context(
                        f"mounted_taskset_{uuid.uuid4().hex}",
                        max_seconds=30,
                        owner=RuntimeOwner("service", "decision-runtime"),
                    ),
                    mounted=True,
                )
            self._executor = ThreadPoolExecutor(
                max_workers=1, thread_name_prefix="replica-training"
            )
            work = self.state_directory / "work"
            work.mkdir(parents=True, exist_ok=True, mode=0o700)
            os.chmod(work, 0o700)
            for stale in work.iterdir():
                if stale.is_dir():
                    shutil.rmtree(stale)
                else:
                    stale.unlink()
            self._recover_local_deletion_targets()
            self._backfill_local_privacy_inventory()
            self._recover_deletions()
            self._recover_pending_promotions()
            self._recover_interrupted_jobs()
        except Exception:
            if hasattr(self, "_executor"):
                self._executor.shutdown(wait=False, cancel_futures=True)
            self.local_connectors.close()
            raise

    def close(self) -> None:
        """Wait for the current job and stop the worker."""
        self._executor.shutdown(wait=True, cancel_futures=True)
        self.local_connectors.close()

    def submit(
        self,
        *,
        backend: str = "fixture",
        max_updates: int,
        max_seconds: float,
        max_credits: float,
        budget_mode: str = "hard",
        taskset_digest: str | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Persist and enqueue one bounded job, returning its initial state."""
        _check_limits(max_updates, max_seconds, max_credits, budget_mode)
        if not isinstance(backend, str):
            raise RuntimeFailure("invalid_input", "backend must be a string.")
        if backend not in self.backends:
            raise RuntimeFailure(
                "backend_unknown",
                f"Backend {json.dumps(backend)} is not configured. Choose one of "
                f"{', '.join(sorted(self.backends))}.",
            )
        connector = self.training_connectors[backend]
        if budget_mode == "hard" and not connector.supports_hard_credit_budget:
            raise RuntimeFailure(
                "hard_budget_unsupported",
                f"Backend {json.dumps(backend)} cannot enforce maxCredits. "
                "Select budgetMode unmetered_local only for an explicitly unsupported local run.",
                409,
            )
        if budget_mode == "unmetered_local" and self.environment == "production":
            raise RuntimeFailure(
                "unmetered_budget_forbidden",
                "unmetered_local training is available only in development and test.",
                409,
            )
        with self._lock:
            selected_taskset = _taskset_digest_value(
                taskset_digest if taskset_digest is not None else self.taskset_digest
            )
            try:
                privacy_context = self._operation_context(
                    f"taskset_privacy_{uuid.uuid4().hex}",
                    max_seconds=30,
                    owner=RuntimeOwner("service", "decision-runtime"),
                )
                for copy_id in _taskset_runtime_copy_ids(selected_taskset):
                    try:
                        copy = self.connectors.privacy.get_copy(
                            copy_id,
                            privacy_context,
                        )
                    except ConnectorError as error:
                        if error.category == "not_found":
                            continue
                        raise
                    self._assert_not_revoked(
                        _copy_provenance(copy), operation="training"
                    )
            except ConnectorError as error:
                if error.category != "not_found":
                    raise _runtime_connector_failure(error) from None
            taskset = self._resolve_taskset(selected_taskset)
            provenance = _taskset_provenance(taskset)
            self._assert_not_revoked(provenance, operation="training")
            if "training" not in provenance["purposes"]:
                raise RuntimeFailure(
                    "training_not_permitted",
                    "The taskset provenance does not permit training.",
                    409,
                )
            submission_key = idempotency_key or f"submit_{uuid.uuid4().hex}"
            job_id = f"job_{hashlib.sha256(submission_key.encode()).hexdigest()[:32]}"
            job = {
                "schemaVersion": JOB_SCHEMA,
                "id": job_id,
                "state": "queued",
                "backend": backend,
                "tasksetDigest": selected_taskset,
                "limits": {
                    "maxUpdates": max_updates,
                    "maxSeconds": float(max_seconds),
                    "maxCredits": float(max_credits),
                    "budgetMode": budget_mode,
                },
                "createdAt": _now(),
                "updatedAt": _now(),
            }
            context = self._operation_context(
                job_id,
                max_seconds=max_seconds,
                owner=RuntimeOwner("service", "decision-runtime"),
                max_credits=max_credits,
                budget_mode=budget_mode,
                idempotency_key=submission_key,
            )
            try:
                try:
                    stored = dict(self.connectors.jobs.get(job_id, context))
                except ConnectorError as error:
                    if error.category != "not_found":
                        raise
                else:
                    if (
                        stored.get("backend") != job["backend"]
                        or stored.get("tasksetDigest") != job["tasksetDigest"]
                        or stored.get("limits") != job["limits"]
                    ):
                        raise ConnectorError(
                            "idempotency_conflict",
                            "The idempotency key was reused with different input.",
                            category="conflict",
                        )
                    return _public_job(stored)
                stored = dict(self.connectors.jobs.create(job_id, job, context))
            except ConnectorError as error:
                raise _runtime_connector_failure(error) from None
            self._lifecycle.register(
                job_id,
                kind="job",
                cancellation=Cancellation(),
                phase="queued",
                taskset_digest=selected_taskset,
            )
            self._executor.submit(self._run_job, job_id)
        return _public_job(stored)

    def register_taskset(
        self,
        digest: str,
        request: Mapping[str, Any],
        *,
        idempotency_key: str,
    ) -> dict[str, Any]:
        """Validate and register one complete private taskset through its connector."""
        claimed = ContentDigest("sha256", digest)
        bundle = _taskset_bundle(claimed, request)
        _normalize_created_at(bundle.manifest.get("createdAt"))
        cancellation = Cancellation()
        context = self._operation_context(
            f"register_taskset_{uuid.uuid4().hex}",
            max_seconds=30,
            owner=RuntimeOwner("service", "decision-runtime"),
            idempotency_key=idempotency_key,
            cancellation=cancellation,
        )
        registered = None
        provenance = _manifest_provenance(bundle.manifest, str(claimed))
        expected_reference = f"uploaded-taskset:{claimed.value}"
        reservation = _runtime_copy(
            "taskset",
            f"uploaded:{expected_reference}",
            expected_reference,
            provenance,
            scope=self.scope,
            connector=type(self.connectors.tasksets).__name__,
            created_at=bundle.manifest.get("createdAt"),
            retention={"mode": "delete_on_withdrawal"},
            use_state="registering",
        )
        reservation_owned = False
        cleanup_failed = False
        with self._lock:
            self._assert_not_revoked(
                provenance,
                operation="taskset upload",
            )
            try:
                try:
                    existing = self.connectors.privacy.get_copy(
                        reservation["id"], context
                    )
                except ConnectorError as error:
                    if error.category != "not_found":
                        raise
                    self.connectors.privacy.put_copy(reservation, context)
                    reservation_owned = True
                else:
                    if existing.get("useState") != "active":
                        self.connectors.privacy.tombstone_copy(
                            reservation["id"],
                            state="registering",
                            retention=reservation["retention"],
                            context=context,
                        )
                        reservation_owned = True
            except ConnectorError as error:
                raise _runtime_connector_failure(error) from None
            self._lifecycle.register(
                context.operation_id,
                kind="upload",
                cancellation=cancellation,
                phase="running",
                taskset_digest=str(claimed),
                provenance=provenance,
            )
        try:
            registered = self.connectors.tasksets.register(bundle, context)
            with self._lock:
                self._assert_not_revoked(
                    provenance,
                    operation="taskset upload",
                )
                self.connectors.privacy.tombstone_copy(
                    reservation["id"],
                    state="active",
                    retention=reservation["retention"],
                    context=context,
                )
                self._record_taskset_copy(registered, context, mounted=False)
                self._cache_taskset(registered)
                try:
                    self._record_usage(
                        context,
                        connector=type(self.connectors.tasksets).__name__,
                        kind="taskset_bytes",
                        quantity=sum(len(image.data) for image in bundle.images),
                        unit="bytes",
                        metadata={
                            "taskCount": len(bundle.tasks),
                            "imageCount": len(bundle.images),
                        },
                    )
                except ConnectorError:
                    pass
        except (ConnectorError, RuntimeFailure) as error:
            with self._lock:
                uncertain = registered
                if (
                    isinstance(error, ConnectorError)
                    and error.code == "taskset_staging_unavailable"
                ):
                    self._privacy_recovery_error = error
                    self._lifecycle.set_phase(
                        context.operation_id, "cleanup_failed"
                    )
                    cleanup_failed = True
                if (
                    uncertain is None
                    and isinstance(error, ConnectorError)
                    and error.code == "taskset_registration_unavailable"
                ):
                    try:
                        uncertain = self.connectors.tasksets.resolve(
                            f"uploaded-taskset:{claimed.value}", context
                        )
                        self._record_taskset_copy(uncertain, context, mounted=False)
                        self._cache_taskset(uncertain)
                    except ConnectorError as recovery_error:
                        if recovery_error.category != "not_found":
                            self._privacy_recovery_error = recovery_error
                if uncertain is not None and (
                    uncertain.created
                    or (
                        isinstance(error, ConnectorError)
                        and error.code == "taskset_registration_unavailable"
                    )
                ):
                    try:
                        conditional_delete = getattr(
                            self.connectors.tasksets, "delete_if_unclaimed", None
                        )
                        deleted = (
                            conditional_delete(
                                uncertain.reference,
                                context=context,
                            )
                            if conditional_delete is not None
                            else False
                        )
                        if not deleted:
                            self.connectors.privacy.tombstone_copy(
                                reservation["id"],
                                state="active",
                                retention=reservation["retention"],
                                context=context,
                            )
                            self._record_taskset_copy(
                                uncertain, context, mounted=False
                            )
                            self._cache_taskset(uncertain)
                        else:
                            self._evict_taskset(str(uncertain.digest))
                            copy_id = _runtime_copy_id(
                                "taskset", f"uploaded:{uncertain.reference}"
                            )
                            try:
                                self.connectors.privacy.tombstone_copy(
                                    copy_id,
                                    state="deleted",
                                    retention={"mode": "deleted", "deletedAt": _now()},
                                    context=context,
                                )
                            except ConnectorError as cleanup_error:
                                if cleanup_error.category != "not_found":
                                    raise
                    except ConnectorError as cleanup_error:
                        self._privacy_recovery_error = cleanup_error
                        self._lifecycle.set_phase(
                            context.operation_id, "cleanup_failed"
                        )
                        cleanup_failed = True
                elif registered is None and reservation_owned:
                    try:
                        self.connectors.privacy.tombstone_copy(
                            reservation["id"],
                            state="deleted",
                            retention={"mode": "deleted", "deletedAt": _now()},
                            context=context,
                        )
                    except ConnectorError as cleanup_error:
                        self._privacy_recovery_error = cleanup_error
                        self._lifecycle.set_phase(
                            context.operation_id, "cleanup_failed"
                        )
                        cleanup_failed = True
            if isinstance(error, ConnectorError):
                raise _runtime_connector_failure(error) from None
            raise
        finally:
            if not cleanup_failed:
                self._lifecycle.finish(context.operation_id)
        return {
            "schemaVersion": TASKSET_UPLOAD_SCHEMA,
            "digest": str(registered.digest),
            "reference": registered.reference,
            "tasks": len(registered.taskset.tasks),
        }

    def disclose(
        self,
        selectors: Mapping[str, str],
        *,
        limit: int = 50,
        cursor: str | None = None,
    ) -> dict[str, Any]:
        """Return bounded, content-free metadata for matching runtime copies."""
        self._ensure_privacy_recovered()
        selected = _disclosure_selectors(selectors)
        context = self._operation_context(
            f"disclosure_{uuid.uuid4().hex}",
            max_seconds=30,
            owner=RuntimeOwner("service", "decision-runtime"),
        )
        try:
            copies, next_cursor = self.connectors.privacy.list_copies(
                selected,
                cursor=cursor,
                limit=limit,
                context=context,
            )
            try:
                self._record_usage(
                    context,
                    connector=type(self.connectors.privacy).__name__,
                    kind="privacy_disclosures",
                    quantity=1,
                    unit="requests",
                    metadata={"copies": len(copies), "paginated": next_cursor is not None},
                )
            except ConnectorError:
                pass
        except ConnectorError as error:
            raise _runtime_connector_failure(error) from None
        return {
            "schemaVersion": DISCLOSURE_SCHEMA,
            "scope": {
                "tenantId": self.scope.tenant_id,
                "repository": self.scope.repository,
            },
            "items": [self._disclosed_copy(copy) for copy in copies],
            "nextCursor": next_cursor,
        }

    def request_deletion(
        self,
        selectors: Mapping[str, str],
        *,
        requested_by: str,
        reason: str,
        idempotency_key: str,
        retention: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Revoke matching runtime use, remove copies, and return a durable receipt."""
        self._refresh_taskset_staging_recovery()
        try:
            self._ensure_privacy_recovered()
        except RuntimeFailure:
            # A deletion request must still durably revoke use while cleanup is unavailable.
            pass
        selected = _disclosure_selectors(selectors)
        if not isinstance(requested_by, str) or not requested_by.strip():
            raise RuntimeFailure("invalid_input", "requestedBy must name the operator.")
        if not isinstance(reason, str) or not reason.strip():
            raise RuntimeFailure("invalid_input", "reason must explain the withdrawal.")
        retained = _retention_request(retention)
        context = self._operation_context(
            f"deletion_{uuid.uuid4().hex}",
            max_seconds=30,
            owner=RuntimeOwner("human", requested_by.strip()),
            idempotency_key=idempotency_key,
        )
        request = {
            "selectors": selected,
            "requestedBy": requested_by.strip(),
            "reason": reason.strip(),
            "retention": retained,
        }
        try:
            with self._lock:
                receipt = dict(self.connectors.privacy.create_deletion(request, context))
                if receipt["selectors"] not in self._revoked_selectors:
                    self._revoked_selectors.append(receipt["selectors"])
            if receipt["state"] != "completed":
                try:
                    receipt = self._process_deletion(receipt, context)
                except ConnectorError as error:
                    if error.category != "conflict":
                        raise
                    receipt = dict(
                        self.connectors.privacy.get_deletion(receipt["id"], context)
                    )
            try:
                self._record_usage(
                    context,
                    connector=type(self.connectors.privacy).__name__,
                    kind="privacy_deletions",
                    quantity=1,
                    unit="requests",
                    metadata={
                        "state": receipt["state"],
                        "items": len(receipt.get("items", ())),
                        "pending": len(receipt.get("pendingItems", ())),
                    },
                )
            except ConnectorError:
                pass
            return receipt
        except ConnectorError as error:
            try:
                self._load_revocation_index()
            except RuntimeFailure:
                pass
            raise _runtime_connector_failure(error) from None

    def deletion(self, deletion_id: str) -> dict[str, Any]:
        """Return one durable content-free deletion receipt."""
        self._refresh_taskset_staging_recovery()
        try:
            self._ensure_privacy_recovered()
        except RuntimeFailure:
            # The durable receipt still needs to expose pending recovery work.
            pass
        context = self._operation_context(
            f"deletion_read_{uuid.uuid4().hex}",
            max_seconds=30,
            owner=RuntimeOwner("service", "decision-runtime"),
        )
        try:
            receipt = dict(self.connectors.privacy.get_deletion(deletion_id, context))
            needs_processing = receipt["state"] != "completed"
            if not needs_processing:
                copies = self._matching_copies(receipt["selectors"], context)
                recorded = {
                    item.get("runtimeCopyId"): item.get("state")
                    for item in receipt.get("items", ())
                    if isinstance(item, dict)
                }
                truncated = receipt.get("detailsTruncated") is True
                needs_processing = any(
                    not _copy_finalized(copy)
                    or (
                        not truncated
                        and _receipt_copy_id(copy) not in recorded
                        and copy["id"] not in recorded
                    )
                    or (
                        (
                            recorded.get(_receipt_copy_id(copy))
                            if _receipt_copy_id(copy) in recorded
                            else recorded.get(copy["id"])
                        )
                        not in (None, copy["useState"])
                    )
                    for copy in copies
                )
            if needs_processing:
                try:
                    return self._process_deletion(receipt, context)
                except ConnectorError as error:
                    if error.category != "conflict":
                        raise
                    return dict(
                        self.connectors.privacy.get_deletion(deletion_id, context)
                    )
            return receipt
        except ConnectorError as error:
            raise _runtime_connector_failure(error) from None

    def _process_deletion(
        self, receipt: dict[str, Any], context: OperationContext
    ) -> dict[str, Any]:
        copies = self._matching_copies(receipt["selectors"], context)
        taskset_digests = {copy["tasksetDigest"] for copy in copies}
        pending: list[dict[str, Any]] = []
        failures: list[dict[str, Any]] = []
        items_by_id = {
            item["runtimeCopyId"]: dict(item)
            for item in receipt.get("items", ())
            if isinstance(item, dict)
            and isinstance(item.get("runtimeCopyId"), str)
            and item.get("state") in ("cancelled", "deleted", "retained")
        }
        recovery_error = self._privacy_recovery_error
        if recovery_error is not None:
            pending.append(
                {
                    "kind": "recovery",
                    "runtimeCopyId": "runtime-private-recovery",
                    "code": recovery_error.code,
                    "retryable": True,
                }
            )
        actionable = [
            copy
            for copy in copies
            if not _copy_finalized(copy)
        ]
        batch_ids = {
            copy["id"]
            for copy in actionable[:DELETION_RECEIPT_DETAIL_LIMIT]
        }
        if len(actionable) > DELETION_RECEIPT_DETAIL_LIMIT:
            pending.append(
                {
                    "kind": "batch",
                    "runtimeCopyId": "remaining-copies",
                    "code": "deletion_batch_pending",
                    "retryable": True,
                    "count": len(actionable)
                    - DELETION_RECEIPT_DETAIL_LIMIT,
                }
            )

        for copy in copies:
            if _copy_finalized(copy):
                receipt_id = _receipt_copy_id(copy)
                existing_item = items_by_id.get(receipt_id)
                legacy_item = items_by_id.pop(copy["id"], None)
                retained_item = existing_item or legacy_item
                items_by_id[receipt_id] = (
                    dict(retained_item, runtimeCopyId=receipt_id)
                    if retained_item is not None
                    and retained_item.get("state") == copy["useState"]
                    else _copy_receipt_item(copy, copy["useState"])
                )
                continue
            if copy["id"] not in batch_ids:
                continue
            if copy.get("useState") == "retained":
                continue
            try:
                self.connectors.privacy.tombstone_copy(
                    copy["id"],
                    state="revoked",
                    retention=None,
                    context=self._deletion_context(
                        receipt, context, f"revoke_{copy['id']}"
                    ),
                )
            except ConnectorError as error:
                pending.append(_pending_item(copy, error))

        for job in self.connectors.jobs.list(
            ("queued", "running"),
            self._deletion_context(receipt, context, "jobs"),
        ):
            if job.get("tasksetDigest") not in taskset_digests:
                continue
            try:
                cancelled = self.connectors.jobs.cancel(
                    job["id"],
                    expected_version=job["version"],
                    context=self._operation_context(
                        f"delete_cancel_{job['id']}",
                        max_seconds=30,
                        owner=context.owner,
                        idempotency_key=f"{receipt['id']}:{job['id']}",
                    ),
                )
                self._lifecycle.cancel(job["id"])
                items_by_id[job["id"]] = {
                    "kind": "job",
                    "runtimeCopyId": job["id"],
                    "state": cancelled["state"],
                }
            except ConnectorError as error:
                if error.category == "conflict":
                    current = self._job_record(job["id"])
                    if current.get("state") in ("cancelled", "failed", "succeeded"):
                        continue
                pending.append(
                    {
                        "kind": "job",
                        "runtimeCopyId": job["id"],
                        "code": error.code,
                        "retryable": error.retryable or error.category in ("conflict", "unavailable"),
                    }
                )

        for operation_id, operation in self._lifecycle.matching(
            receipt["selectors"], taskset_digests
        ):
            operation.cancellation.cancel()
            if operation.phase == "queued":
                continue
            if operation.kind == "inference":
                active_copy = next(
                    (
                        copy
                        for copy in copies
                        if copy["kind"] == "inference"
                        and not _copy_finalized(copy)
                        and _selectors_match_provenance(
                            receipt["selectors"], _copy_provenance(copy)
                        )
                    ),
                    None,
                )
                pending.append(
                    {
                        "kind": "inference",
                        "runtimeCopyId": (
                            _receipt_copy_id(active_copy)
                            if active_copy is not None
                            else operation_id
                        ),
                        "code": (
                            "work_directory_cleanup_unavailable"
                            if operation.phase == "cleanup_failed"
                            else "operation_cancelling"
                        ),
                        "retryable": True,
                    }
                )
            elif operation.kind == "job":
                pending.append(
                    {
                        "kind": "job",
                        "runtimeCopyId": operation_id,
                        "code": (
                            "work_directory_cleanup_unavailable"
                            if operation.phase == "cleanup_failed"
                            else "operation_cancelling"
                        ),
                        "retryable": True,
                    }
                )
            elif operation.kind == "upload":
                pending.append(
                    {
                        "kind": "taskset",
                        "runtimeCopyId": operation_id,
                        "code": (
                            "work_directory_cleanup_unavailable"
                            if operation.phase == "cleanup_failed"
                            else "operation_cancelling"
                        ),
                        "retryable": True,
                    }
                )

        retention = (
            receipt.get("retention")
            if _retention_active(receipt.get("retention"))
            else None
        )
        operations_pending = any(
            item["code"]
            in (
                "operation_cancelling",
                "work_directory_cleanup_unavailable",
                recovery_error.code if recovery_error is not None else "",
            )
            for item in pending
        )
        deleted_candidate_references: set[str] = set()
        for copy in sorted(
            copies,
            key=lambda item: (
                {"taskset": 0, "candidate": 1, "report": 2, "inference": 3}.get(
                    item["kind"], 4
                ),
                item["id"],
            ),
        ):
            if _copy_finalized(copy):
                continue
            if copy["id"] not in batch_ids:
                continue
            if operations_pending:
                continue
            if any(_pending_matches_copy(item, copy) for item in pending):
                continue
            try:
                operation_context = self._deletion_context(
                    receipt, context, f"copy_{copy['id']}"
                )
                effective_retention = retention
                if (
                    effective_retention is None
                    and copy["kind"] == "taskset"
                    and copy["storage"]["reference"].startswith("mounted-taskset:")
                ):
                    effective_retention = {
                        **copy["retention"],
                        "legalReason": (
                            "The mounted source remains under operator-controlled retention."
                        ),
                        "reason": (
                            "The mounted source remains under operator-controlled retention."
                        ),
                        "authority": "runtime configuration",
                    }
                elif (
                    effective_retention is None
                    and copy["kind"] == "taskset"
                    and copy.get("retention", {}).get("mode")
                    == "superseded_registration"
                ):
                    effective_retention = copy["retention"]
                if effective_retention is not None:
                    updated = self.connectors.privacy.tombstone_copy(
                        copy["id"],
                        state="retained",
                        retention=effective_retention,
                        context=operation_context,
                    )
                    state = updated["useState"]
                else:
                    storage = copy["storage"]
                    if copy["kind"] == "taskset":
                        self.connectors.tasksets.delete(
                            storage["reference"], operation_context
                        )
                        self._evict_taskset(copy["tasksetDigest"])
                    elif copy["kind"] in ("candidate", "report"):
                        if storage["reference"] not in deleted_candidate_references:
                            self.connectors.candidates.delete(
                                storage["reference"], operation_context
                            )
                            deleted_candidate_references.add(storage["reference"])
                    elif copy["kind"] == "inference":
                        connector = self.inference_connectors.get(storage["connector"])
                        if connector is None:
                            raise ConnectorError(
                                "inference_connector_unavailable",
                                "The inference connector is unavailable.",
                                category="unavailable",
                                retryable=True,
                            )
                        connector.delete(storage["reference"], operation_context)
                    else:
                        raise ConnectorError(
                            "runtime_copy_kind_unsupported",
                            "The runtime copy kind cannot be deleted.",
                            category="invalid_input",
                        )
                    self.connectors.privacy.tombstone_copy(
                        copy["id"],
                        state="deleted",
                        retention={"mode": "deleted", "deletedAt": _now()},
                        context=operation_context,
                    )
                    state = "deleted"
                items_by_id[_receipt_copy_id(copy)] = _copy_receipt_item(
                    copy,
                    state,
                    retention=updated["retention"] if state == "retained" else None,
                )
            except ConnectorError as error:
                target = _pending_item(copy, error)
                if error.category in ("invalid_input", "integrity", "unauthorized"):
                    failures.append(target)
                else:
                    pending.append(target)

        updated = dict(receipt)
        all_items = sorted(
            items_by_id.values(),
            key=lambda item: (item["kind"], item["runtimeCopyId"]),
        )
        all_pending = sorted(
            pending, key=lambda item: (item["kind"], item["runtimeCopyId"])
        )
        all_failures = sorted(
            failures, key=lambda item: (item["kind"], item["runtimeCopyId"])
        )
        updated["items"] = all_items[:DELETION_RECEIPT_DETAIL_LIMIT]
        updated["pendingItems"] = all_pending[:DELETION_RECEIPT_DETAIL_LIMIT]
        updated["failures"] = all_failures[:DELETION_RECEIPT_DETAIL_LIMIT]
        updated["itemCounts"] = {
            state: sum(item.get("state") == state for item in all_items)
            for state in ("cancelled", "deleted", "retained")
        }
        updated["pendingCount"] = len(all_pending)
        updated["failureCount"] = len(all_failures)
        updated["detailsTruncated"] = any(
            len(items) > DELETION_RECEIPT_DETAIL_LIMIT
            for items in (all_items, all_pending, all_failures)
        )
        updated["updatedAt"] = _now()
        updated.pop("pending", None)
        updated["state"] = (
            "completed"
            if not all_pending and not all_failures
            else "pending"
        )
        updated.setdefault("revokedAt", updated["updatedAt"])
        if updated["state"] == "completed":
            updated.setdefault("completedAt", updated["updatedAt"])
        else:
            updated.pop("completedAt", None)
        return dict(
            self.connectors.privacy.update_deletion(
                receipt["id"],
                updated,
                expected_version=receipt["version"],
                context=self._deletion_context(
                    receipt, context, f"receipt_{receipt['version']}"
                ),
            )
        )

    def _deletion_context(
        self,
        receipt: Mapping[str, Any],
        context: OperationContext,
        kind: str,
    ) -> OperationContext:
        return self._operation_context(
            f"{receipt['id']}_{kind}_{uuid.uuid4().hex}",
            max_seconds=30,
            owner=context.owner,
            idempotency_key=f"{receipt['id']}:{kind}",
        )

    def _matching_copies(
        self, selectors: Mapping[str, str], context: OperationContext
    ) -> list[dict[str, Any]]:
        cursor = None
        copies: list[dict[str, Any]] = []
        while True:
            page, cursor = self.connectors.privacy.list_copies(
                selectors,
                cursor=cursor,
                limit=100,
                context=self._operation_context(
                    f"deletion_inventory_{uuid.uuid4().hex}",
                    max_seconds=30,
                    owner=context.owner,
                ),
            )
            copies.extend(dict(copy) for copy in page)
            if cursor is None:
                return copies

    def _record_taskset_copy(
        self,
        taskset: TasksetArtifact,
        context: OperationContext,
        *,
        mounted: bool,
    ) -> None:
        provenance = _taskset_provenance(taskset)
        withdrawn = mounted and any(
            _selectors_match_provenance(selectors, provenance)
            for selectors in self._revoked_selectors
        )
        identity = (
            f"mounted:{taskset.reference}"
            if mounted
            else f"uploaded:{taskset.reference}"
        )
        record = _runtime_copy(
            "taskset",
            identity,
            taskset.reference,
            provenance,
            scope=self.scope,
            connector=type(self.connectors.tasksets).__name__,
            created_at=taskset.taskset.metadata.get("createdAt"),
            retention={
                **dict(provenance.get("retention", {})),
                "mode": (
                    "operator_managed"
                    if mounted
                    else "delete_on_withdrawal"
                ),
                **(
                    {
                        "reason": (
                            "The mounted source remains under operator-controlled retention "
                            "after training consent withdrawal."
                        ),
                        "legalReason": (
                            "The mounted source remains under operator-controlled retention "
                            "after training consent withdrawal."
                        ),
                        "authority": "runtime configuration",
                    }
                    if withdrawn
                    else {}
                ),
            },
            use_state="retained" if withdrawn else "active",
        )
        try:
            existing = self.connectors.privacy.get_copy(record["id"], context)
        except ConnectorError as error:
            if error.category != "not_found":
                raise
            self.connectors.privacy.put_copy(record, context)
        else:
            if not mounted:
                self._reconcile_registering_copy(existing, context)
            if mounted and (
                existing.get("retention", {}).get("mode") != "operator_managed"
                or withdrawn
            ):
                self.connectors.privacy.tombstone_copy(
                    record["id"],
                    state="retained" if withdrawn else existing["useState"],
                    retention=record["retention"],
                    context=context,
                )
        if not mounted:
            legacy_copy_id = _runtime_copy_id(
                "taskset",
                f"uploaded:taskset:{taskset.digest.value}",
            )
            if legacy_copy_id != record["id"]:
                try:
                    self.connectors.privacy.get_copy(legacy_copy_id, context)
                except ConnectorError as error:
                    if error.category != "not_found":
                        raise
                else:
                    self.connectors.privacy.tombstone_copy(
                        legacy_copy_id,
                        state="retained",
                        retention={
                            "mode": "superseded_registration",
                            "reason": (
                                "A verified taskset registration supersedes this legacy "
                                "registration record."
                            ),
                            "authority": "runtime migration",
                        },
                        context=context,
                    )

    def _disclosed_copy(self, copy: Mapping[str, Any]) -> dict[str, Any]:
        safe = dict(copy)
        safe["reviewDigest"] = (safe.get("reviewDigests") or [None])[0]
        safe["evidenceDigest"] = safe.get("evidenceDigest")
        if safe["kind"] == "candidate":
            promotion = self.promotion(required=False)
            safe["promotionState"] = (
                "promoted"
                if promotion is not None
                and promotion.get("candidateId") == safe["storage"]["reference"]
                and safe["useState"] == "active"
                else safe.get("promotionState", "eligible")
            )
        return safe

    def _assert_not_revoked(
        self, provenance: Mapping[str, Any], *, operation: str
    ) -> None:
        if (
            self._privacy_recovery_error is not None
            or self._lifecycle.recovery_needed()
        ):
            self._ensure_privacy_recovered()
        if any(
            _selectors_match_provenance(selectors, provenance)
            for selectors in self._revoked_selectors
        ):
            raise RuntimeFailure(
                "deletion_revoked",
                f"Training consent is withdrawn; {operation} is not allowed.",
                409,
            )

    def _ensure_privacy_recovered(self) -> None:
        with self._lock:
            observed_error = self._privacy_recovery_error
            if observed_error is None and not self._lifecycle.recovery_needed():
                return
        try:
            recover_staging = getattr(
                self.local_connectors.tasksets, "recover_staging", None
            )
            if recover_staging is not None:
                recover_staging()
            self._recover_private_work_directories()
            self._backfill_local_privacy_inventory()
        except ConnectorError as error:
            with self._lock:
                self._privacy_recovery_error = error
            raise _runtime_connector_failure(error) from None
        except RuntimeFailure:
            current = self._privacy_recovery_error or observed_error
            if current is None:
                raise
            raise _runtime_connector_failure(current) from None
        with self._lock:
            if (
                self._privacy_recovery_error is observed_error
                and not self._lifecycle.recovery_needed()
            ):
                self._privacy_recovery_error = None

    def _refresh_taskset_staging_recovery(self) -> None:
        if self._lifecycle.has_kind("upload"):
            return
        recover_staging = getattr(
            self.local_connectors.tasksets, "recover_staging", None
        )
        if recover_staging is None:
            return
        try:
            recover_staging()
        except ConnectorError as error:
            with self._lock:
                self._privacy_recovery_error = error

    def _recover_private_work_directories(self) -> None:
        for operation_id in self._lifecycle.cleanup_failed():
            try:
                self._remove_private_work_directory(
                    self.state_directory / "work" / operation_id
                )
            except ConnectorError as error:
                with self._lock:
                    self._privacy_recovery_error = error
                raise _runtime_connector_failure(error) from None
            self._lifecycle.finish(operation_id)

    def _load_revocation_index(self) -> None:
        context = self._operation_context(
            f"revocation_index_{uuid.uuid4().hex}",
            max_seconds=30,
            owner=RuntimeOwner("service", "decision-runtime"),
        )
        try:
            receipts = self.connectors.privacy.list_deletions(
                ("revoking", "pending", "completed"), context
            )
        except ConnectorError as error:
            raise _runtime_connector_failure(error) from None
        with self._lock:
            known = {
                tuple(sorted(selectors.items()))
                for selectors in self._revoked_selectors
            }
            for receipt in receipts:
                selectors = dict(receipt["selectors"])
                identity = tuple(sorted(selectors.items()))
                if identity not in known:
                    self._revoked_selectors.append(selectors)
                    known.add(identity)

    def cancel(self, job_id: str, *, idempotency_key: str) -> dict[str, Any]:
        """Cooperatively cancel one queued or running job."""
        identifier = _checked_id(job_id, "job_")
        with self._lock:
            job = self._job_record(identifier)
            if job["state"] == "cancelled":
                return _public_job(job)
            if job["state"] in ("succeeded", "failed"):
                raise RuntimeFailure(
                    "job_terminal",
                    "A completed job cannot be cancelled.",
                    409,
                )
            context = self._operation_context(
                f"cancel_{uuid.uuid4().hex}",
                max_seconds=30,
                owner=RuntimeOwner("service", "decision-runtime"),
                idempotency_key=idempotency_key,
            )
            try:
                cancelled = dict(
                    self.connectors.jobs.cancel(
                        identifier,
                        expected_version=job["version"],
                        context=context,
                    )
                )
                self._lifecycle.cancel(identifier)
                self._record_usage(
                    context,
                    connector=type(self.connectors.jobs).__name__,
                    kind="job_cancellations",
                    quantity=1,
                    unit="requests",
                    metadata={"previousState": job["state"]},
                )
            except ConnectorError as error:
                raise _runtime_connector_failure(error) from None
        return _public_job(cancelled)

    def job(self, job_id: str) -> dict[str, Any]:
        """Return one persisted job."""
        return _public_job(self._job_record(job_id))

    def _job_record(self, job_id: str) -> dict[str, Any]:
        identifier = _checked_id(job_id, "job_")
        try:
            return dict(
                self.connectors.jobs.get(
                    identifier,
                    self._operation_context(
                        f"read_{uuid.uuid4().hex}",
                        max_seconds=30,
                        owner=RuntimeOwner("service", "decision-runtime"),
                    ),
                )
            )
        except ConnectorError as error:
            raise _runtime_connector_failure(error) from None

    def candidate(self, candidate_id: str) -> dict[str, Any]:
        """Return one immutable candidate manifest and evaluation report."""
        identifier = _checked_id(candidate_id, "candidate_")
        context = self._operation_context(
            f"candidate_{uuid.uuid4().hex}",
            max_seconds=30,
            owner=RuntimeOwner("service", "decision-runtime"),
        )
        try:
            candidate = self.connectors.candidates.get(identifier, context)
        except ConnectorError as error:
            raise _runtime_connector_failure(error) from None
        manifest = dict(candidate.manifest)
        report_artifact = next(
            (
                artifact
                for artifact in candidate.artifacts
                if artifact.metadata.get("name") == "evaluation.json"
            ),
            None,
        )
        try:
            report = json.loads(report_artifact.data) if report_artifact else None
        except (UnicodeDecodeError, json.JSONDecodeError):
            report = None
        if not isinstance(report, dict):
            raise RuntimeFailure(
                "candidate_damaged",
                f"Candidate {candidate_id} has no valid evaluation report.",
                500,
            )
        adapter = manifest.get("adapter", {})
        adapter_file = adapter.get("file") if isinstance(adapter, dict) else None
        if (
            not isinstance(adapter, dict)
            or not isinstance(adapter_file, str)
            or Path(adapter_file).name != adapter_file
            or not isinstance(adapter.get("digest"), str)
            or manifest.get("schemaVersion") != CANDIDATE_SCHEMA
            or manifest.get("id") != candidate_id
            or manifest.get("tasksetDigest") != report.get("tasksetDigest")
            or not isinstance(manifest.get("productionEligible"), bool)
        ):
            raise RuntimeFailure(
                "candidate_damaged", f"Candidate {candidate_id} has an invalid adapter record.", 500
            )
        try:
            adapter_artifact = next(
                artifact
                for artifact in candidate.artifacts
                if artifact.metadata.get("name") == adapter_file
            )
            adapter_bytes = adapter_artifact.data
        except StopIteration:
            raise RuntimeFailure(
                "candidate_damaged", f"Candidate {candidate_id} has no readable adapter.", 500
            ) from None
        adapter_digest = "sha256:" + hashlib.sha256(adapter_bytes).hexdigest()
        manifest_identity = dict(manifest)
        manifest_identity.pop("id", None)
        expected_id = _candidate_id(manifest_identity, adapter_bytes, report)
        if adapter_digest != adapter["digest"] or expected_id != candidate_id:
            raise RuntimeFailure(
                "candidate_damaged",
                f"Candidate {candidate_id} no longer matches its immutable identity.",
                500,
            )
        return {"manifest": manifest, "evaluation": report}

    def promote(
        self,
        candidate_id: str,
        *,
        promoted_by: str,
        expected_generation: int,
        idempotency_key: str,
    ) -> dict[str, Any]:
        """Explicitly make one candidate the version inference serves."""
        if not isinstance(promoted_by, str) or not promoted_by.strip():
            raise RuntimeFailure("invalid_input", "promotedBy must name the operator.")
        expected_generation = _expected_generation(expected_generation)
        with self._lock:
            context = self._operation_context(
                f"promote_{uuid.uuid4().hex}",
                max_seconds=30,
                owner=RuntimeOwner("human", promoted_by.strip()),
                idempotency_key=idempotency_key,
            )
            self._recover_pending_promotions(context)
            current = self.promotion(required=False)
            current_generation = current["generation"] if current else 0
            if current_generation == expected_generation:
                self._promotable_candidate(candidate_id)
            try:
                result = self.connectors.candidates.promote(
                    candidate_id,
                    expected_generation=expected_generation,
                    operation="promote",
                    context=context,
                )
                promotion = self.local_connectors.candidates.promotion_json(
                    context,
                    generation=result.generation,
                )
            except ConnectorError as error:
                raise _runtime_connector_failure(error) from None
            assert promotion is not None
            return promotion

    def rollback(
        self,
        *,
        rolled_back_by: str,
        expected_generation: int,
        idempotency_key: str,
    ) -> dict[str, Any]:
        """Promote the immediately previous candidate as a new explicit generation."""
        if not isinstance(rolled_back_by, str) or not rolled_back_by.strip():
            raise RuntimeFailure("invalid_input", "rolledBackBy must name the operator.")
        expected_generation = _expected_generation(expected_generation)
        with self._lock:
            context = self._operation_context(
                f"rollback_{uuid.uuid4().hex}",
                max_seconds=30,
                owner=RuntimeOwner("human", rolled_back_by.strip()),
                idempotency_key=idempotency_key,
            )
            self._recover_pending_promotions(context)
            current = self.promotion()
            try:
                retry = self.local_connectors.candidates.promotion_retry_json(
                    context,
                    expected_generation=expected_generation,
                    operation="rollback",
                )
            except ConnectorError as error:
                raise _runtime_connector_failure(error) from None
            if retry is not None:
                candidate_id = retry["candidateId"]
            elif current["generation"] == expected_generation:
                candidate_id = current.get("previousCandidateId")
            else:
                candidate_id = current.get("candidateId")
            if not isinstance(candidate_id, str):
                raise RuntimeFailure(
                    "rollback_unavailable",
                    "The current promotion has no previous candidate to restore.",
                    409,
                )
            if current["generation"] == expected_generation:
                self._promotable_candidate(candidate_id)
            try:
                result = self.connectors.candidates.promote(
                    candidate_id,
                    expected_generation=expected_generation,
                    operation="rollback",
                    context=context,
                )
                promotion = self.local_connectors.candidates.promotion_json(
                    context,
                    generation=result.generation,
                )
            except ConnectorError as error:
                raise _runtime_connector_failure(error) from None
            assert promotion is not None
            return promotion

    def promotion(self, *, required: bool = True) -> dict[str, Any] | None:
        """Return the current promotion, or fail closed when inference has no promoted model."""
        context = self._operation_context(
            f"promotion_{uuid.uuid4().hex}",
            max_seconds=30,
            owner=RuntimeOwner("service", "decision-runtime"),
        )
        try:
            promotion = self.local_connectors.candidates.promotion_json(context)
        except ConnectorError as error:
            raise _runtime_connector_failure(error) from None
        if promotion is None:
            if required:
                raise RuntimeFailure(
                    "candidate_not_promoted",
                    "No candidate is promoted. Promote an evaluated candidate before inference.",
                    409,
                )
            return None
        return promotion

    def ready(self) -> dict[str, Any]:
        """Return readiness detail after checking the promoted candidate and backend."""
        promotion = self.promotion()
        manifest = self._promotable_candidate(promotion["candidateId"])
        connector = self.inference_connectors[manifest["backend"]]
        readiness = getattr(connector, "readiness", lambda: None)()
        if readiness is None:
            return {"status": "ready"}
        if not readiness.get("inference", False):
            reason = readiness.get("status")
            if not isinstance(reason, str) or not re.fullmatch(
                r"[a-z][a-z0-9_]{0,63}",
                reason,
            ):
                reason = "backend_unavailable"
            raise RuntimeFailure(
                reason,
                f"Promoted candidate backend {manifest['backend']} is not ready for inference.",
                503,
            )
        return {
            "status": "ready",
            "backend": readiness,
        }

    def evaluate(
        self,
        request: Mapping[str, Any],
        *,
        timeout_seconds: float = 120,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Answer one prototype page with the promoted candidate."""
        _check_request(request)
        retry_lock = None
        retry_reference = None
        retry_copy = None
        retry_copy_created = False
        retry_result_preexisting = False
        inference_succeeded = False
        effective_idempotency_key = idempotency_key or f"inference-{uuid.uuid4().hex}"
        with self._lock:
            promotion = self.promotion()
            candidate_id = promotion["candidateId"]
            manifest = self._promotable_candidate(candidate_id)
            connector = self.inference_connectors.get(manifest["backend"])
            if connector is None:
                raise RuntimeFailure(
                    "backend_unavailable",
                    f"Promoted candidate backend {manifest['backend']} is not configured.",
                    503,
                )
            privacy_context = self._operation_context(
                f"inference_copy_{uuid.uuid4().hex}",
                max_seconds=30,
                owner=RuntimeOwner("service", "decision-runtime"),
            )
            try:
                copy = self.connectors.privacy.get_copy(
                    _runtime_copy_id("candidate", candidate_id),
                    privacy_context,
                )
            except ConnectorError as error:
                raise _runtime_connector_failure(error) from None
            provenance = _copy_provenance(copy)
            if getattr(connector, "persists_results", False):
                retry_reference = connector.reference(effective_idempotency_key)
            if idempotency_key is not None:
                lock, users = self._inference_idempotency_locks.get(
                    idempotency_key,
                    (threading.Lock(), 0),
                )
                self._inference_idempotency_locks[idempotency_key] = (
                    lock,
                    users + 1,
                )
                retry_lock = lock
        if retry_lock is not None:
            retry_lock.acquire()
            try:
                with self._lock:
                    current_promotion = self.promotion()
                    if current_promotion["candidateId"] != candidate_id:
                        raise RuntimeFailure(
                            "idempotency_conflict",
                            "The idempotency key crossed a promotion change.",
                            409,
                        )
                self._assert_not_revoked(provenance, operation="inference")
            except Exception:
                self._release_inference_idempotency_lock(
                    idempotency_key,
                    retry_lock,
                )
                raise
        privacy_context = self._operation_context(
            f"inference_copy_{uuid.uuid4().hex}",
            max_seconds=30,
            owner=RuntimeOwner("service", "decision-runtime"),
        )
        try:
            with self._lock:
                self._assert_not_revoked(provenance, operation="inference")
                if isinstance(retry_reference, str):
                    retry_result_preexisting = connector.has_result(
                        retry_reference, privacy_context
                    )
                    result_candidate = getattr(connector, "result_candidate", None)
                    if retry_result_preexisting and result_candidate is not None:
                        stored_candidate_id = result_candidate(
                            retry_reference, privacy_context
                        )
                        if stored_candidate_id != candidate_id:
                            raise RuntimeFailure(
                                "idempotency_conflict",
                                "The idempotency key was reused for another promoted candidate.",
                                409,
                            )
                    retry_copy = _runtime_copy(
                        "inference",
                        retry_reference,
                        retry_reference,
                        provenance,
                        scope=self.scope,
                        connector=manifest["backend"],
                        created_at=_now(),
                        retention={"mode": "delete_on_withdrawal"},
                        parent_copy_ids=(
                            _runtime_copy_id("candidate", candidate_id),
                        ),
                        use_state="registering",
                    )
                    try:
                        existing_retry = self.connectors.privacy.get_copy(
                            retry_copy["id"], privacy_context
                        )
                    except ConnectorError as error:
                        if error.category != "not_found":
                            raise
                        self.connectors.privacy.put_copy(retry_copy, privacy_context)
                        retry_copy_created = True
                    else:
                        if existing_retry.get("parentRuntimeCopyIds") != list(
                            retry_copy["parentRuntimeCopyIds"]
                        ):
                            raise RuntimeFailure(
                                "idempotency_conflict",
                                "The idempotency key was reused for another candidate.",
                                409,
                            )
                        if existing_retry.get("useState") == "deleted":
                            self.connectors.privacy.tombstone_copy(
                                retry_copy["id"],
                                state="registering",
                                retention=retry_copy["retention"],
                                context=privacy_context,
                            )
                            retry_copy_created = True
                cancellation = Cancellation()
                context = self._operation_context(
                    f"inference_{uuid.uuid4().hex}",
                    max_seconds=timeout_seconds,
                    owner=RuntimeOwner("service", "decision-runtime"),
                    cancellation=cancellation,
                )
                self._lifecycle.register(
                    context.operation_id,
                    kind="inference",
                    cancellation=cancellation,
                    phase="running",
                    provenance=provenance,
                )
                if effective_idempotency_key:
                    context = OperationContext(
                        operation_id=context.operation_id,
                        idempotency_key=effective_idempotency_key,
                        scope=context.scope,
                        owner=context.owner,
                        deadline=context.deadline,
                        cancellation=context.cancellation,
                    )
        except Exception as error:
            if retry_lock is not None:
                self._release_inference_idempotency_lock(
                    idempotency_key,
                    retry_lock,
                )
            if isinstance(error, ConnectorError):
                raise _runtime_connector_failure(error) from None
            raise
        work = self.state_directory / "work" / context.operation_id
        try:
            work.mkdir(mode=0o700)
        except OSError:
            self._lifecycle.finish(context.operation_id)
            self._cleanup_inference_retry_reservation(
                connector,
                retry_reference,
                retry_copy,
                owns_result=not retry_result_preexisting,
                owns_copy=retry_copy_created,
            )
            if retry_lock is not None:
                self._release_inference_idempotency_lock(
                    idempotency_key,
                    retry_lock,
                )
            raise RuntimeFailure(
                "work_directory_unavailable",
                "The inference work directory could not be created.",
                500,
            ) from None
        try:
            adapter = self.local_connectors.candidates.artifact_path(
                candidate_id,
                manifest["adapter"]["file"],
                context,
            )
        except ConnectorError as error:
            cleanup_failed = False
            try:
                self._remove_private_work_directory(work)
            except ConnectorError as cleanup_error:
                with self._lock:
                    self._privacy_recovery_error = cleanup_error
                    self._lifecycle.set_phase(
                        context.operation_id, "cleanup_failed"
                    )
                cleanup_failed = True
            if not cleanup_failed:
                self._lifecycle.finish(context.operation_id)
            self._cleanup_inference_retry_reservation(
                connector,
                retry_reference,
                retry_copy,
                owns_result=not retry_result_preexisting,
                owns_copy=retry_copy_created,
            )
            if retry_lock is not None:
                self._release_inference_idempotency_lock(
                    idempotency_key,
                    retry_lock,
                )
            raise _runtime_connector_failure(error) from None
        started = time.monotonic()
        operation_error: Exception | None = None
        work_cleanup_failed = False
        capacity = self._inference_capacity.get(manifest["backend"])
        acquired = capacity is None or capacity.acquire(blocking=False)
        if not acquired:
            cleanup_failed = False
            try:
                self._remove_private_work_directory(work)
            except ConnectorError as cleanup_error:
                with self._lock:
                    self._privacy_recovery_error = cleanup_error
                    self._lifecycle.set_phase(
                        context.operation_id, "cleanup_failed"
                    )
                cleanup_failed = True
            if not cleanup_failed:
                self._lifecycle.finish(context.operation_id)
            self._cleanup_inference_retry_reservation(
                connector,
                retry_reference,
                retry_copy,
                owns_result=not retry_result_preexisting,
                owns_copy=retry_copy_created,
            )
            if retry_lock is not None:
                self._release_inference_idempotency_lock(
                    idempotency_key,
                    retry_lock,
                )
            raise RuntimeFailure(
                "capacity_temporarily_unavailable",
                f"Promoted candidate backend {manifest['backend']} is already serving "
                "its maximum concurrent inference requests.",
                503,
            )
        try:
            credential = (
                self._acquire_credential("inference", context)
                if getattr(connector, "requires_credential", True)
                else None
            )
            project_request = getattr(connector, "project_request", _backend_request)
            connector_request = dict(project_request(request))
            connector_request["expectedGeneration"] = promotion["generation"]
            answers = dict(
                _run_inference(
                    connector,
                    adapter,
                    connector_request,
                    work_directory=work,
                    context=context,
                    credential=credential,
                )
            )
        except ConnectorError as error:
            if error.category == "cancelled":
                try:
                    self._assert_not_revoked(provenance, operation="inference")
                except RuntimeFailure as revoked:
                    operation_error = revoked
                else:
                    operation_error = _runtime_connector_failure(error)
            else:
                operation_error = _runtime_connector_failure(error)
        except Exception as error:
            operation_error = error
        finally:
            if capacity is not None:
                capacity.release()
            try:
                self._remove_private_work_directory(work)
            except ConnectorError as error:
                with self._lock:
                    self._privacy_recovery_error = error
                    self._lifecycle.set_phase(
                        context.operation_id, "cleanup_failed"
                    )
                work_cleanup_failed = True
                if operation_error is None:
                    operation_error = _runtime_connector_failure(error)
        try:
            self._record_usage(
                context,
                connector=connector.name,
                kind="inference_seconds",
                quantity=time.monotonic() - started,
                unit="seconds",
            )
        except ConnectorError as error:
            if operation_error is None:
                operation_error = _runtime_connector_failure(error)
        try:
            if operation_error is not None:
                raise operation_error
            evaluations = []
            for key, question in request["questions"].items():
                if question.get("type") != "noul":
                    continue
                probabilities = answers.get(key, {}).get("probabilities")
                if not _valid_yes_no(probabilities):
                    raise RuntimeFailure(
                        "inference_failed",
                        f"The promoted candidate did not answer question {json.dumps(key)}.",
                        500,
                    )
                total = probabilities.get("yes", 0) + probabilities.get("no", 0)
                yes = probabilities.get("yes", 0) / total
                answers[key] = {"probabilities": {"yes": yes, "no": 1.0 - yes}}
                evaluations.append(
                    {
                        "learningId": key,
                        "followsProbability": yes,
                        "breaksProbability": 1.0 - yes,
                    }
                )
            if retry_copy is not None:
                activation_context = self._operation_context(
                    f"inference_activate_{uuid.uuid4().hex}",
                    max_seconds=30,
                    owner=RuntimeOwner("service", "decision-runtime"),
                )
                with self._lock:
                    self._assert_not_revoked(provenance, operation="inference")
                    try:
                        self.connectors.privacy.tombstone_copy(
                            retry_copy["id"],
                            state="active",
                            retention=retry_copy["retention"],
                            context=activation_context,
                        )
                    except ConnectorError as error:
                        raise _runtime_connector_failure(error) from None
            with self._lock:
                self._assert_not_revoked(provenance, operation="inference")
            inference_succeeded = True
            return {
                "schemaVersion": INFERENCE_SCHEMA,
                "candidateId": candidate_id,
                "promotionGeneration": promotion["generation"],
                "answers": answers,
                "evaluations": evaluations,
            }
        finally:
            if not work_cleanup_failed:
                self._lifecycle.finish(context.operation_id)
            if (
                isinstance(retry_reference, str)
                and retry_copy is not None
                and not inference_succeeded
            ):
                self._cleanup_inference_retry_reservation(
                    connector,
                    retry_reference,
                    retry_copy,
                    owns_result=not retry_result_preexisting,
                    owns_copy=retry_copy_created,
                )
            if retry_lock is not None:
                self._release_inference_idempotency_lock(
                    idempotency_key,
                    retry_lock,
                )

    def _release_inference_idempotency_lock(
        self,
        idempotency_key: str | None,
        lock: threading.Lock,
    ) -> None:
        lock.release()
        assert idempotency_key is not None
        with self._lock:
            current, users = self._inference_idempotency_locks[idempotency_key]
            assert current is lock and users > 0
            if users == 1:
                del self._inference_idempotency_locks[idempotency_key]
            else:
                self._inference_idempotency_locks[idempotency_key] = (
                    lock,
                    users - 1,
                )

    def _cleanup_inference_retry_reservation(
        self,
        connector: InferenceConnector,
        reference: str | None,
        copy: Mapping[str, Any] | None,
        *,
        owns_result: bool = True,
        owns_copy: bool = True,
    ) -> None:
        if not isinstance(reference, str) or copy is None:
            return
        context = self._operation_context(
            f"inference_retry_cleanup_{uuid.uuid4().hex}",
            max_seconds=30,
            owner=RuntimeOwner("service", "decision-runtime"),
        )
        try:
            if owns_result:
                connector.delete(reference, context)
            if owns_copy or owns_result:
                self.connectors.privacy.tombstone_copy(
                    copy["id"],
                    state="deleted",
                    retention={"mode": "deleted", "deletedAt": _now()},
                    context=context,
                )
        except ConnectorError:
            # The registering inventory remains visible and retryable for deletion.
            pass

    def _remove_private_work_directory(self, work: Path) -> None:
        try:
            shutil.rmtree(work)
        except FileNotFoundError:
            return
        except OSError as error:
            raise ConnectorError(
                "private_work_cleanup_unavailable",
                "Temporary private runtime data could not be removed.",
                category="unavailable",
                retryable=True,
            ) from error

    def _run_job(self, job_id: str) -> None:
        job: dict[str, Any] = {}
        work = self.state_directory / "work" / job_id
        context: OperationContext | None = None
        connector: TrainingConnector | None = None
        durable_finished = False
        lease = None
        try:
            with self._lock:
                job = self._job_record(job_id)
                operation = self._lifecycle.operation(job_id)
                if operation is None:
                    cancellation = Cancellation()
                    self._lifecycle.register(
                        job_id,
                        kind="job",
                        cancellation=cancellation,
                        phase="queued",
                        taskset_digest=job.get("tasksetDigest"),
                    )
                else:
                    cancellation = operation.cancellation
                context = self._operation_context(
                    job_id,
                    max_seconds=job["limits"]["maxSeconds"],
                    owner=RuntimeOwner("worker", "single-node-runtime"),
                    cancellation=cancellation,
                    max_credits=job["limits"]["maxCredits"],
                    budget_mode=job["limits"]["budgetMode"],
                )
                lease = self.connectors.jobs.acquire(
                    job_id,
                    ttl_seconds=job["limits"]["maxSeconds"] + 30,
                    context=context,
                )
                updated = dict(job)
                updated.update(state="running", startedAt=_now(), updatedAt=_now())
                job = dict(
                    self.connectors.jobs.update(
                        job_id,
                        updated,
                        expected_version=job["version"],
                        lease=lease,
                        context=context,
                    )
                )
                self._lifecycle.set_phase(job_id, "running")
            try:
                self._remove_private_work_directory(work)
            except ConnectorError as cleanup_error:
                with self._lock:
                    self._privacy_recovery_error = cleanup_error
                    self._lifecycle.set_phase(job_id, "cleanup_failed")
                raise RuntimeFailure(
                    "backend_failed",
                    "The training work directory could not be prepared.",
                    500,
                ) from None
            work.mkdir(mode=0o700)
            connector = self.training_connectors[job["backend"]]
            credential = (
                self._acquire_credential("training", context)
                if getattr(connector, "requires_credential", True)
                else None
            )
            try:
                taskset = self._resolve_taskset(job["tasksetDigest"]).taskset
            except RuntimeFailure as error:
                if error.code not in ("taskset_damaged", "taskset_not_found"):
                    raise
                raise RuntimeFailure(
                    "taskset_changed",
                    "The taskset changed after this job was submitted.",
                    409,
                ) from None
            result = _run_backend(
                connector,
                taskset,
                work,
                expected_taskset_digest=job["tasksetDigest"],
                max_updates=job["limits"]["maxUpdates"],
                context=context,
                credential=credential,
            )
            context = OperationContext(
                operation_id=context.operation_id,
                idempotency_key=context.idempotency_key,
                scope=context.scope,
                owner=context.owner,
                deadline=time.monotonic() + 30,
                cancellation=context.cancellation,
                max_credits=context.max_credits,
                budget_mode=context.budget_mode,
            )
            with self._lock:
                usage = _validated_training_usage(result, context, connector)
                job["usage"] = [_public_usage(item) for item in usage]
                try:
                    _enforce_training_budget(usage, context)
                except RuntimeFailure as error:
                    job.update(
                        state="failed",
                        error={"code": error.code, "message": _durable_job_error(error)},
                        completedAt=_now(),
                        updatedAt=_now(),
                    )
                    job = dict(
                        self.connectors.jobs.update(
                            job_id,
                            job,
                            expected_version=job["version"],
                            lease=lease,
                            context=context,
                        )
                    )
                    durable_finished = True
                else:
                    context.cancellation.raise_if_requested()
                    durable = self._job_record(job_id)
                    if durable["state"] == "cancelled":
                        raise ConnectorError(
                            "operation_cancelled",
                            "The operation was cancelled.",
                            category="cancelled",
                        )
                    candidate_id = self._persist_candidate(
                        job,
                        result,
                        taskset_digest=job["tasksetDigest"],
                        usage=usage,
                        context=context,
                    )
                    job.update(
                        state="succeeded",
                        candidateId=candidate_id,
                        completedAt=_now(),
                        updatedAt=_now(),
                    )
                    job = dict(
                        self.connectors.jobs.update(
                            job_id,
                            job,
                            expected_version=job["version"],
                            lease=lease,
                            context=context,
                        )
                    )
                    durable_finished = True
                try:
                    for index, item in enumerate(usage):
                        self._record_connector_usage(context, item, index=index)
                except ConnectorError as usage_error:
                    job["usageError"] = {
                        "code": usage_error.code,
                        "message": "Connector operation failed.",
                    }
                    try:
                        job = dict(
                            self.connectors.jobs.update(
                                job_id,
                                job,
                                expected_version=job["version"],
                                lease=lease,
                                context=self._operation_context(
                                    f"usage_error_{job_id}",
                                    max_seconds=30,
                                    owner=lease.owner,
                                ),
                            )
                        )
                    except ConnectorError:
                        pass
        except Exception as error:
            if isinstance(error, ConnectorError) and error.category == "cancelled":
                job.update(
                    state="cancelled",
                    completedAt=_now(),
                    updatedAt=_now(),
                )
                job.pop("error", None)
            else:
                code = (
                    error.code
                    if isinstance(error, (RuntimeFailure, ConnectorError))
                    else "backend_failed"
                )
                job.update(
                    state="failed",
                    error={"code": code, "message": _durable_job_error(error)},
                    completedAt=_now(),
                    updatedAt=_now(),
                )
        finally:
            if context is not None and lease is not None and not durable_finished:
                try:
                    job = dict(
                        self.connectors.jobs.update(
                            job_id,
                            job,
                            expected_version=job["version"],
                            lease=lease,
                            context=self._operation_context(
                                f"finish_{job_id}",
                                max_seconds=30,
                                owner=RuntimeOwner("worker", "single-node-runtime"),
                            ),
                        )
                    )
                except ConnectorError as error:
                    if error.category != "conflict":
                        job["error"] = {
                            "code": error.code,
                            "message": "The durable job update failed.",
                        }
            if lease is not None:
                try:
                    self.connectors.jobs.release(
                        lease,
                        self._operation_context(
                            f"release_{job_id}",
                            max_seconds=30,
                            owner=lease.owner,
                        ),
                    )
                except ConnectorError:
                    pass
            cleanup_failed = False
            try:
                self._remove_private_work_directory(work)
            except ConnectorError as cleanup_error:
                with self._lock:
                    self._privacy_recovery_error = cleanup_error
                    self._lifecycle.set_phase(job_id, "cleanup_failed")
                cleanup_failed = True
            if not cleanup_failed:
                self._lifecycle.finish(job_id)

    def _persist_candidate(
        self,
        job: Mapping[str, Any],
        result: TrainingResult,
        *,
        taskset_digest: str,
        usage: tuple[Usage, ...],
        context: OperationContext,
    ) -> str:
        check_context(context)
        taskset = self._resolve_taskset(taskset_digest)
        provenance = _taskset_provenance(taskset)
        self._assert_not_revoked(provenance, operation="candidate persistence")
        if (
            Path(result.adapter_name).name != result.adapter_name
            or result.adapter_name in ("manifest.json", "evaluation.json")
        ):
            raise RuntimeFailure(
                "backend_failed", "The backend returned an unsafe adapter file name.", 500
            )
        report = _candidate_evaluation(
            taskset_digest, result.baseline_report, result.candidate_report
        )
        adapter_digest = "sha256:" + hashlib.sha256(result.adapter).hexdigest()
        manifest_identity = {
            "schemaVersion": CANDIDATE_SCHEMA,
            "backend": job["backend"],
            "tasksetDigest": taskset_digest,
            "trainingJobId": job["id"],
            "createdAt": _now(),
            "adapter": {
                "file": result.adapter_name,
                "digest": adapter_digest,
                "bytes": len(result.adapter),
            },
            "productionEligible": bool(
                self.backends[job["backend"]].production_eligible
            ),
            "metadata": dict(result.metadata),
            "usage": [_public_usage(item) for item in usage],
        }
        candidate_id = _candidate_id(manifest_identity, result.adapter, report)
        manifest = {"id": candidate_id, **manifest_identity}
        try:
            artifacts = (
                Artifact(
                    ContentDigest(
                        "sha256",
                        hashlib.sha256(result.adapter).hexdigest(),
                    ),
                    "application/json"
                    if result.adapter_name.endswith(".json")
                    else "application/octet-stream",
                    result.adapter,
                    {"name": result.adapter_name},
                ),
                Artifact(
                    ContentDigest(
                        "sha256",
                        hashlib.sha256(_json_bytes(report)).hexdigest(),
                    ),
                    "application/json",
                    _json_bytes(report),
                    {"name": "evaluation.json"},
                ),
            )
            candidate_copy = _runtime_copy(
                "candidate",
                candidate_id,
                candidate_id,
                provenance,
                scope=self.scope,
                connector=type(self.connectors.candidates).__name__,
                created_at=manifest["createdAt"],
                retention=dict(
                    provenance.get("retention", {"mode": "delete_on_withdrawal"})
                ),
                promotion_state="eligible",
                use_state="registering",
            )
            self.connectors.privacy.put_copy(candidate_copy, context)
            self.connectors.privacy.put_copy(
                _runtime_copy(
                    "report",
                    f"{candidate_id}:evaluation.json",
                    candidate_id,
                    provenance,
                    scope=self.scope,
                    connector=type(self.connectors.candidates).__name__,
                    created_at=manifest["createdAt"],
                    retention=dict(
                        provenance.get("retention", {"mode": "delete_on_withdrawal"})
                    ),
                    parent_copy_ids=(candidate_copy["id"],),
                    use_state="registering",
                ),
                context,
            )
            try:
                self.connectors.candidates.put(
                    Candidate(
                        candidate_id,
                        ContentDigest(
                            "sha256",
                            hashlib.sha256(
                                _json_bytes(manifest)
                                + b"\0"
                                + result.adapter
                                + _json_bytes(report)
                            ).hexdigest(),
                        ),
                        manifest,
                        artifacts,
                    ),
                    context,
                )
                for copy_id in (
                    candidate_copy["id"],
                    _runtime_copy_id("report", f"{candidate_id}:evaluation.json"),
                ):
                    self.connectors.privacy.tombstone_copy(
                        copy_id,
                        state="active",
                        retention=provenance["retention"],
                        context=context,
                    )
            except ConnectorError:
                try:
                    self.connectors.candidates.delete(candidate_id, context)
                except ConnectorError:
                    # Registering inventory remains visible for deletion recovery.
                    raise
                else:
                    for copy_id in (
                        candidate_copy["id"],
                        _runtime_copy_id("report", f"{candidate_id}:evaluation.json"),
                    ):
                        self.connectors.privacy.tombstone_copy(
                            copy_id,
                            state="deleted",
                            retention={"mode": "deleted", "deletedAt": _now()},
                            context=context,
                        )
                raise
        except ConnectorError as error:
            raise _runtime_connector_failure(error) from None
        return candidate_id

    def _recover_interrupted_jobs(self) -> None:
        context = self._operation_context(
            f"recovery_{uuid.uuid4().hex}",
            max_seconds=30,
            owner=RuntimeOwner("service", "decision-runtime"),
        )
        try:
            jobs = self.connectors.jobs.list(("queued", "running"), context)
            for existing in jobs:
                lease = self.connectors.jobs.acquire(
                    existing["id"],
                    ttl_seconds=30,
                    context=context,
                )
                job = dict(existing)
                job.update(
                    state="failed",
                    error={
                        "code": "runtime_restarted",
                        "message": "The runtime stopped before this job completed. Submit it again.",
                    },
                    completedAt=_now(),
                    updatedAt=_now(),
                )
                self.connectors.jobs.update(
                    job["id"],
                    job,
                    expected_version=existing["version"],
                    lease=lease,
                    context=context,
                )
                self.connectors.jobs.release(lease, context)
        except ConnectorError as error:
            raise _runtime_connector_failure(error) from None

    def _backfill_local_privacy_inventory(self) -> None:
        try:
            tasksets = self.local_connectors.tasksets.list_manifests(
                self._backfill_context("tasksets")
            )
            for item in tasksets:
                context = self._backfill_context("taskset")
                self._record_taskset_manifest_copy(item, context)
            known_taskset_references = {item["reference"] for item in tasksets}
            list_all_copies = getattr(
                self.connectors.privacy, "list_all_copies", None
            )
            if list_all_copies is not None:
                context = self._backfill_context("taskset-registrations")
                for copy in list_all_copies(context):
                    if (
                        copy["kind"] == "taskset"
                        and copy["useState"] == "registering"
                        and copy["storage"]["reference"]
                        not in known_taskset_references
                    ):
                        self.connectors.privacy.tombstone_copy(
                            copy["id"],
                            state="deleted",
                            retention={"mode": "deleted", "deletedAt": _now()},
                            context=context,
                        )
            stored_candidates = {
                manifest["id"]: manifest
                for manifest in self.local_connectors.candidates.list_manifests(
                    self._backfill_context("candidates")
                )
            }
            for candidate_id, manifest in stored_candidates.items():
                context = self._backfill_context("candidate")
                candidate_copy_id = _runtime_copy_id("candidate", candidate_id)
                report_copy_id = _runtime_copy_id(
                    "report", f"{candidate_id}:evaluation.json"
                )
                existing_candidate = None
                existing_report = None
                try:
                    existing_candidate = self.connectors.privacy.get_copy(
                        candidate_copy_id, context
                    )
                except ConnectorError as error:
                    if error.category != "not_found":
                        raise
                try:
                    existing_report = self.connectors.privacy.get_copy(
                        report_copy_id, context
                    )
                except ConnectorError as error:
                    if error.category != "not_found":
                        raise
                if existing_candidate is not None and existing_report is not None:
                    self._reconcile_registering_copy(existing_candidate, context)
                    self._reconcile_registering_copy(existing_report, context)
                    continue
                taskset_digest_value = manifest.get("tasksetDigest")
                if not isinstance(taskset_digest_value, str):
                    raise RuntimeFailure(
                        "candidate_provenance_missing",
                        f"Candidate {candidate_id} does not name its taskset.",
                        500,
                    )
                taskset = self._resolve_taskset(taskset_digest_value)
                provenance = _taskset_provenance(taskset)
                candidate_copy = _runtime_copy(
                    "candidate",
                    candidate_id,
                    candidate_id,
                    provenance,
                    scope=self.scope,
                    connector=type(self.connectors.candidates).__name__,
                    created_at=manifest.get("createdAt"),
                    retention=provenance["retention"],
                    promotion_state="eligible",
                )
                try:
                    existing_candidate = self.connectors.privacy.get_copy(
                        candidate_copy["id"], context
                    )
                except ConnectorError as error:
                    if error.category != "not_found":
                        raise
                    self.connectors.privacy.put_copy(candidate_copy, context)
                else:
                    self._reconcile_registering_copy(existing_candidate, context)
                report_copy = _runtime_copy(
                    "report",
                    f"{candidate_id}:evaluation.json",
                    candidate_id,
                    provenance,
                    scope=self.scope,
                    connector=type(self.connectors.candidates).__name__,
                    created_at=manifest.get("createdAt"),
                    retention=provenance["retention"],
                    parent_copy_ids=(candidate_copy["id"],),
                )
                try:
                    existing_report = self.connectors.privacy.get_copy(
                        report_copy["id"], context
                    )
                except ConnectorError as error:
                    if error.category != "not_found":
                        raise
                    self.connectors.privacy.put_copy(report_copy, context)
                else:
                    self._reconcile_registering_copy(existing_report, context)
            for item in tasksets:
                context = self._backfill_context("registrations")
                cursor = None
                while True:
                    copies, cursor = self.connectors.privacy.list_copies(
                        {"tasksetDigest": item["digest"]},
                        cursor=cursor,
                        limit=100,
                        context=context,
                    )
                    for copy in copies:
                        if (
                            copy["kind"] in ("candidate", "report")
                            and copy["useState"] == "registering"
                            and copy["storage"]["reference"] not in stored_candidates
                        ):
                            self.connectors.privacy.tombstone_copy(
                                copy["id"],
                                state="deleted",
                                retention={"mode": "deleted", "deletedAt": _now()},
                                context=context,
                            )
                    if cursor is None:
                        break
            candidate_backends = {
                candidate_id: manifest.get("backend")
                for candidate_id, manifest in stored_candidates.items()
                if isinstance(manifest.get("backend"), str)
            }
            migrated_inference_references: list[
                tuple[InferenceConnector, str, str]
            ] = []
            for connector in self.inference_connectors.values():
                adopt_legacy = getattr(connector, "adopt_legacy_results", None)
                if adopt_legacy is not None:
                    migrated_inference_references.extend(
                        (connector, legacy, current)
                        for legacy, current in adopt_legacy(
                            candidate_backends,
                            self._backfill_context("inference-migration"),
                        )
                    )
            for connector, legacy_reference, current_reference in migrated_inference_references:
                context = self._backfill_context("inference-copy-migration")
                if legacy_reference != current_reference:
                    legacy_copy_id = _runtime_copy_id(
                        "inference", legacy_reference
                    )
                    try:
                        self.connectors.privacy.get_copy(legacy_copy_id, context)
                    except ConnectorError as error:
                        if error.category != "not_found":
                            raise
                    else:
                        self.connectors.privacy.tombstone_copy(
                            legacy_copy_id,
                            state="deleted",
                            retention={
                                "mode": "deleted",
                                "deletedAt": _now(),
                                "reason": (
                                    "The inference result moved to its configured backend "
                                    f"namespace {current_reference}."
                                ),
                                "authority": "runtime migration",
                            },
                            context=context,
                        )
                finalize_legacy = getattr(
                    connector, "finalize_legacy_result", None
                )
                if finalize_legacy is not None:
                    finalize_legacy(legacy_reference, context)
            first_inference = next(iter(self.inference_connectors.values()), None)
            purge_legacy = getattr(
                first_inference, "purge_unowned_legacy_results", None
            )
            if purge_legacy is not None:
                purge_legacy(
                    candidate_backends,
                    tuple(self.inference_connectors),
                    self._backfill_context("inference-legacy-cleanup"),
                )
            stored_inference_copy_ids: set[str] = set()
            for backend, connector in self.inference_connectors.items():
                context = self._backfill_context("inference-results")
                for result in connector.list_results(context):
                    candidate_id = result["candidateId"]
                    candidate_copy = self.connectors.privacy.get_copy(
                        _runtime_copy_id("candidate", candidate_id),
                        context,
                    )
                    provenance = _copy_provenance(candidate_copy)
                    retry_copy = _runtime_copy(
                        "inference",
                        result["reference"],
                        result["reference"],
                        provenance,
                        scope=self.scope,
                        connector=backend,
                        created_at=result["createdAt"],
                        retention={"mode": "delete_on_withdrawal"},
                        parent_copy_ids=(candidate_copy["id"],),
                    )
                    stored_inference_copy_ids.add(retry_copy["id"])
                    try:
                        existing_retry = self.connectors.privacy.get_copy(
                            retry_copy["id"], context
                        )
                    except ConnectorError as error:
                        if error.category != "not_found":
                            raise
                        self.connectors.privacy.put_copy(retry_copy, context)
                    else:
                        self._reconcile_registering_copy(existing_retry, context)
            for item in tasksets:
                context = self._backfill_context("inference-registrations")
                cursor = None
                while True:
                    copies, cursor = self.connectors.privacy.list_copies(
                        {"tasksetDigest": item["digest"]},
                        cursor=cursor,
                        limit=100,
                        context=context,
                    )
                    for copy in copies:
                        if (
                            copy["kind"] == "inference"
                            and copy["useState"] == "registering"
                            and copy["id"] not in stored_inference_copy_ids
                        ):
                            self.connectors.privacy.tombstone_copy(
                                copy["id"],
                                state="deleted",
                                retention={"mode": "deleted", "deletedAt": _now()},
                                context=context,
                            )
                    if cursor is None:
                        break
        except ConnectorError as error:
            raise _runtime_connector_failure(error) from None

    def _reconcile_registering_copy(
        self,
        copy: Mapping[str, Any],
        context: OperationContext,
    ) -> None:
        if copy.get("useState") != "registering":
            return
        revoked = any(
            _selectors_match_provenance(selectors, _copy_provenance(copy))
            for selectors in self._revoked_selectors
        )
        self.connectors.privacy.tombstone_copy(
            copy["id"],
            state="revoked" if revoked else "active",
            retention=None,
            context=context,
        )

    def _backfill_context(self, kind: str) -> OperationContext:
        return self._operation_context(
            f"privacy_backfill_{kind}_{uuid.uuid4().hex}",
            max_seconds=30,
            owner=RuntimeOwner("service", "decision-runtime"),
        )

    def _record_taskset_manifest_copy(
        self,
        item: Mapping[str, Any],
        context: OperationContext,
    ) -> None:
        provenance = _manifest_provenance(item["manifest"], item["digest"])
        mounted = bool(item["mounted"])
        withdrawn = mounted and any(
            _selectors_match_provenance(selectors, provenance)
            for selectors in self._revoked_selectors
        )
        identity = (
            f"mounted:{item['reference']}"
            if mounted
            else f"uploaded:{item['reference']}"
        )
        record = _runtime_copy(
            "taskset",
            identity,
            item["reference"],
            provenance,
            scope=self.scope,
            connector=type(self.connectors.tasksets).__name__,
            created_at=item["manifest"].get("createdAt"),
            retention={
                **provenance["retention"],
                "mode": "operator_managed" if mounted else "delete_on_withdrawal",
                **(
                    {
                        "reason": (
                            "The mounted source remains under operator-controlled retention "
                            "after training consent withdrawal."
                        ),
                        "legalReason": (
                            "The mounted source remains under operator-controlled retention "
                            "after training consent withdrawal."
                        ),
                        "authority": "runtime configuration",
                    }
                    if withdrawn
                    else {}
                ),
            },
            use_state="retained" if withdrawn else "active",
        )
        try:
            existing = self.connectors.privacy.get_copy(record["id"], context)
        except ConnectorError as error:
            if error.category != "not_found":
                raise
            self.connectors.privacy.put_copy(record, context)
        else:
            if not mounted:
                self._reconcile_registering_copy(existing, context)
            elif (
                existing.get("retention", {}).get("mode") != "operator_managed"
                or withdrawn
            ):
                self.connectors.privacy.tombstone_copy(
                    record["id"],
                    state="retained" if withdrawn else existing["useState"],
                    retention=record["retention"],
                    context=context,
                )
        if not mounted:
            legacy_copy_id = _runtime_copy_id(
                "taskset",
                f"uploaded:taskset:{item['digest'].removeprefix('sha256:')}",
            )
            if legacy_copy_id != record["id"]:
                try:
                    self.connectors.privacy.get_copy(legacy_copy_id, context)
                except ConnectorError as error:
                    if error.category != "not_found":
                        raise
                else:
                    self.connectors.privacy.tombstone_copy(
                        legacy_copy_id,
                        state="retained",
                        retention={
                            "mode": "superseded_registration",
                            "reason": (
                                "A verified taskset registration supersedes this legacy "
                                "registration record."
                            ),
                            "authority": "runtime migration",
                        },
                        context=context,
                    )

    def _recover_deletions(self) -> None:
        try:
            for receipt in self.connectors.privacy.list_deletions(
                ("revoking", "pending", "completed"),
                self._operation_context(
                    f"deletion_recovery_list_{uuid.uuid4().hex}",
                    max_seconds=30,
                    owner=RuntimeOwner("service", "decision-runtime"),
                ),
            ):
                context = self._operation_context(
                    f"deletion_recovery_{uuid.uuid4().hex}",
                    max_seconds=30,
                    owner=RuntimeOwner("service", "decision-runtime"),
                )
                copies = self._matching_copies(receipt["selectors"], context)
                recorded = {
                    item.get("runtimeCopyId"): item.get("state")
                    for item in receipt.get("items", ())
                    if isinstance(item, dict)
                }
                truncated = receipt.get("detailsTruncated") is True
                if receipt["state"] != "completed" or any(
                    not _copy_finalized(copy)
                    or (
                        not truncated
                        and _receipt_copy_id(copy) not in recorded
                        and copy["id"] not in recorded
                    )
                    or (
                        (
                            recorded.get(_receipt_copy_id(copy))
                            if _receipt_copy_id(copy) in recorded
                            else recorded.get(copy["id"])
                        )
                        not in (None, copy["useState"])
                    )
                    for copy in copies
                ):
                    self._process_deletion(dict(receipt), context)
        except ConnectorError as error:
            raise _runtime_connector_failure(error) from None

    def _recover_local_deletion_targets(self) -> None:
        """Remove locally owned bytes for durable withdrawals before reading manifests."""
        try:
            receipts = self.connectors.privacy.list_deletions(
                ("revoking", "pending", "completed"),
                self._backfill_context("deletion-targets"),
            )
            deleted_candidates: set[str] = set()
            for receipt in receipts:
                if _retention_active(receipt.get("retention")):
                    continue
                context = self._backfill_context("deletion-target")
                for copy in self._matching_copies(receipt["selectors"], context):
                    if _copy_finalized(copy):
                        continue
                    storage = copy["storage"]
                    if copy["kind"] == "taskset":
                        if storage["reference"].startswith("mounted-taskset:"):
                            continue
                        self.connectors.tasksets.delete(
                            storage["reference"], context
                        )
                    elif copy["kind"] in ("candidate", "report"):
                        if storage["reference"] in deleted_candidates:
                            continue
                        self.connectors.candidates.delete(
                            storage["reference"], context
                        )
                        deleted_candidates.add(storage["reference"])
                    elif copy["kind"] == "inference":
                        connector = self.inference_connectors.get(
                            storage["connector"]
                        )
                        if connector is None:
                            continue
                        connector.delete(storage["reference"], context)
                    else:
                        continue
                    self.connectors.privacy.tombstone_copy(
                        copy["id"],
                        state="deleted",
                        retention={"mode": "deleted", "deletedAt": _now()},
                        context=context,
                    )
        except ConnectorError as error:
            if error.category not in ("not_found", "conflict", "unavailable"):
                raise _runtime_connector_failure(error) from None

    def _recover_pending_promotions(
        self, context: OperationContext | None = None
    ) -> None:
        selected = context or self._operation_context(
            f"promotion_recovery_{uuid.uuid4().hex}",
            max_seconds=30,
            owner=RuntimeOwner("service", "decision-runtime"),
        )
        try:
            pending = self.local_connectors.candidates.pending_promotions_json(selected)
            for promotion in pending:
                try:
                    self._promotable_candidate(promotion["candidateId"])
                except RuntimeFailure as error:
                    if error.code != "deletion_revoked":
                        raise
                    self.local_connectors.candidates.discard_pending_promotion(
                        promotion["candidateId"],
                        selected,
                    )
            self.local_connectors.candidates.recover_promotion(selected)
        except ConnectorError as error:
            raise _runtime_connector_failure(error) from None

    def _promotable_candidate(self, candidate_id: str) -> dict[str, Any]:
        context = self._operation_context(
            f"candidate_privacy_{uuid.uuid4().hex}",
            max_seconds=30,
            owner=RuntimeOwner("service", "decision-runtime"),
        )
        try:
            copy = self.connectors.privacy.get_copy(
                _runtime_copy_id("candidate", candidate_id),
                context,
            )
            self._assert_not_revoked(
                _copy_provenance(copy), operation="promotion or inference"
            )
            if copy.get("useState") != "active":
                raise RuntimeFailure(
                    "candidate_not_found",
                    f"Candidate {candidate_id} is not available for promotion or inference.",
                    404,
                )
        except ConnectorError as error:
            if error.category == "not_found":
                raise RuntimeFailure(
                    "candidate_provenance_missing",
                    f"Candidate {candidate_id} has no runtime provenance.",
                    500,
                ) from None
            raise _runtime_connector_failure(error) from None
        candidate = self.candidate(candidate_id)["manifest"]
        try:
            self._verify_taskset(candidate["tasksetDigest"])
        except RuntimeFailure as error:
            if error.code not in (
                "taskset_damaged",
                "taskset_digest_invalid",
                "taskset_not_found",
            ):
                raise
            raise RuntimeFailure(
                "candidate_mismatch", "The candidate belongs to another taskset.", 409
            ) from None
        backend = self.backends.get(candidate["backend"])
        if backend is None:
            raise RuntimeFailure(
                "backend_unavailable",
                f"Candidate backend {candidate['backend']} is not configured.",
                503,
            )
        if self.environment == "production" and not candidate.get("productionEligible"):
            raise RuntimeFailure(
                "candidate_not_production_eligible",
                f"Backend {candidate['backend']} produces development and test candidates only.",
                409,
            )
        return candidate

    def _operation_context(
        self,
        operation_id: str,
        *,
        max_seconds: float,
        owner: RuntimeOwner,
        idempotency_key: str | None = None,
        cancellation: Cancellation | None = None,
        max_credits: float | None = None,
        budget_mode: str = "none",
    ) -> OperationContext:
        return OperationContext(
            operation_id=operation_id,
            idempotency_key=idempotency_key or operation_id,
            scope=self.scope,
            owner=owner,
            deadline=time.monotonic() + max_seconds,
            cancellation=cancellation or Cancellation(),
            max_credits=max_credits,
            budget_mode=budget_mode,
        )

    def _resolve_taskset(self, digest: str):
        normalized = _taskset_digest_value(digest)
        with self._lock:
            cached = self._tasksets.get(normalized)
            if cached is not None:
                if cached.taskset.directory.is_dir():
                    self._tasksets.move_to_end(normalized)
                    return cached
                self._tasksets.pop(normalized, None)
                self._verified_taskset_directories.pop(normalized, None)
        try:
            resolved = self.connectors.tasksets.resolve(
                f"taskset:{ContentDigest('sha256', normalized.removeprefix('sha256:')).value}",
                self._operation_context(
                    f"resolve_taskset_{uuid.uuid4().hex}",
                    max_seconds=30,
                    owner=RuntimeOwner("service", "decision-runtime"),
                ),
            )
            self._cache_taskset(resolved)
            return resolved
        except (ValueError, ConnectorError) as error:
            if isinstance(error, ConnectorError):
                raise _runtime_connector_failure(error) from None
            raise RuntimeFailure(
                "taskset_digest_invalid",
                "tasksetDigest must be a SHA-256 digest.",
            ) from None

    def _verify_taskset(self, digest: str) -> None:
        normalized = _taskset_digest_value(digest)
        with self._lock:
            directory = self._verified_taskset_directories.get(normalized)
            if directory is not None:
                if directory.is_dir():
                    return
                self._verified_taskset_directories.pop(normalized, None)
                self._tasksets.pop(normalized, None)
        self._resolve_taskset(normalized)

    def _cache_taskset(self, artifact: TasksetArtifact) -> None:
        digest = str(artifact.digest)
        with self._lock:
            self._verified_taskset_directories[digest] = artifact.taskset.directory
            self._tasksets[digest] = artifact
            self._tasksets.move_to_end(digest)
            while len(self._tasksets) > TASKSET_CACHE_LIMIT:
                self._tasksets.popitem(last=False)

    def _evict_taskset(self, digest: str) -> None:
        normalized = _taskset_digest_value(digest)
        with self._lock:
            self._tasksets.pop(normalized, None)
            self._verified_taskset_directories.pop(normalized, None)

    def _acquire_credential(
        self, audience: str, context: OperationContext
    ) -> Credential | None:
        credential = self.credentials.acquire(audience, context)
        if credential is None:
            return None
        if (
            credential.audience != audience
            or credential.scope != context.scope
            or credential.operation_id != context.operation_id
            or credential.expires_at <= time.monotonic()
            or credential.expires_at > context.deadline
        ):
            raise ConnectorError(
                "credential_scope_invalid",
                "The credential is not restricted to this operation and scope.",
                category="unauthorized",
            )
        return credential

    def _record_usage(
        self,
        context: OperationContext,
        *,
        connector: str,
        kind: str,
        quantity: float,
        unit: str,
        metadata: Mapping[str, Any] | None = None,
    ) -> None:
        reporting_context = OperationContext(
            operation_id=context.operation_id,
            idempotency_key=f"{context.idempotency_key}:usage",
            scope=context.scope,
            owner=context.owner,
            deadline=time.monotonic() + 5,
            cancellation=Cancellation(),
        )
        self.observability.record(
            Usage(
                operation_id=context.operation_id,
                scope=context.scope,
                connector=connector,
                kind=kind,
                quantity=quantity,
                unit=unit,
                metadata=metadata or {},
                source="runtime-measured",
            ),
            reporting_context,
        )

    def _record_connector_usage(
        self, context: OperationContext, usage: Usage, *, index: int
    ) -> None:
        reporting_context = OperationContext(
            operation_id=context.operation_id,
            idempotency_key=f"{context.idempotency_key}:usage:{index}:{usage.kind}",
            scope=context.scope,
            owner=context.owner,
            deadline=time.monotonic() + 5,
            cancellation=Cancellation(),
        )
        self.observability.record(usage, reporting_context)

def _public_job(job: Mapping[str, Any]) -> dict[str, Any]:
    public = dict(job)
    public.pop("version", None)
    return public


def _candidate_evaluation(
    taskset_digest: str,
    baseline: Mapping[str, Any],
    candidate: Mapping[str, Any],
) -> dict[str, Any]:
    base_reward = baseline.get("meanReward")
    candidate_reward = candidate.get("meanReward")
    if not isinstance(base_reward, (int, float)) or not isinstance(candidate_reward, (int, float)):
        raise RuntimeFailure(
            "evaluation_failed", "Baseline and candidate reports need numeric meanReward.", 500
        )
    base_ece = baseline.get("noul", {}).get("ece")
    candidate_ece = candidate.get("noul", {}).get("ece")
    ece_delta = (
        candidate_ece - base_ece
        if isinstance(base_ece, (int, float)) and isinstance(candidate_ece, (int, float))
        else None
    )
    return {
        "schemaVersion": CANDIDATE_REPORT_SCHEMA,
        "tasksetDigest": taskset_digest,
        "split": candidate.get("split", "test"),
        "baseline": dict(baseline),
        "candidate": dict(candidate),
        "evidence": {
            "meanRewardDelta": candidate_reward - base_reward,
            "improvesMeanReward": candidate_reward > base_reward,
            "calibrationErrorDelta": ece_delta,
            "calibrationNotWorse": None if ece_delta is None else ece_delta <= 0,
        },
    }


def _candidate_id(
    manifest: Mapping[str, Any],
    adapter: bytes,
    report: Mapping[str, Any],
) -> str:
    identity = hashlib.sha256()
    identity.update(_json_bytes(manifest))
    identity.update(b"\0")
    identity.update(adapter)
    identity.update(_json_bytes(report))
    return f"candidate_{identity.hexdigest()[:32]}"


def _evaluate_fixture(taskset: Taskset, probabilities: Mapping[str, float]) -> dict[str, Any]:
    split = "test"
    predictions = {
        task.id: _fixture_answers(
            {key: question.spec for key, question in task.questions.items()}, probabilities
        )
        for task in taskset.by_split[split]
    }
    try:
        return evaluate(taskset, predictions, split)
    except EvaluationError as error:
        raise RuntimeFailure("evaluation_failed", str(error)) from None


def _fixture_answers(
    questions: Mapping[str, Any], probabilities: Mapping[str, float]
) -> dict[str, Any]:
    answers = {}
    for key, question in questions.items():
        if question["type"] == "noul":
            yes = float(probabilities.get(key, 0.5))
            answers[key] = {"probabilities": {"yes": yes, "no": 1.0 - yes}}
        else:
            if question["type"] == "choice":
                criteria = question["criteria"]
                options = tuple(criteria if isinstance(criteria, list) else criteria.keys())
            else:
                criteria = question["criteria"]
                levels = criteria if isinstance(criteria, int) else len(criteria)
                options = tuple(str(level) for level in range(levels))
            answers[key] = {"probabilities": {option: 1.0 / len(options) for option in options}}
    return answers


def _taskset_digest_value(value: str | None) -> str:
    if not isinstance(value, str):
        raise RuntimeFailure(
            "taskset_required",
            "tasksetDigest is required when the runtime has no mounted default taskset.",
        )
    raw = value.removeprefix("sha256:")
    try:
        return str(ContentDigest("sha256", raw))
    except ValueError:
        raise RuntimeFailure(
            "taskset_digest_invalid",
            "tasksetDigest must be a SHA-256 digest.",
        ) from None


def _manifest_provenance(
    manifest: Mapping[str, Any], taskset_digest: str
) -> dict[str, Any]:
    source = manifest.get("provenance", {})
    if not isinstance(source, Mapping):
        source = {}

    def strings(name: str) -> list[str]:
        value = source.get(name, ())
        if not isinstance(value, (list, tuple)) or not value or not all(
            isinstance(item, str) and item for item in value
        ):
            raise RuntimeFailure(
                "taskset_provenance_invalid",
                f"The taskset manifest must name non-empty {name}.",
            )
        return sorted(set(value))

    permitting = manifest.get("permittingGrants", ())
    permitting_grants = (
        [item for item in permitting if isinstance(item, Mapping)]
        if isinstance(permitting, list)
        else []
    )
    grant_ids = (
        strings("grantIds")
        if "grantIds" in source
        else sorted(
            {
                item["id"]
                for item in permitting_grants
                if isinstance(item.get("id"), str) and item["id"]
            }
        )
    )
    purposes = (
        strings("purposes")
        if "purposes" in source
        else sorted(
            {
                purpose
                for item in permitting_grants
                for purpose in item.get("purposes", ())
                if isinstance(purpose, str) and purpose
            }
        )
    )
    review_digests = (
        strings("reviewDigests")
        if "reviewDigests" in source
        else (
            [manifest["reviewDigest"]]
            if isinstance(manifest.get("reviewDigest"), str)
            else []
        )
    )
    evidence_digests = (
        strings("evidenceDigests")
        if "evidenceDigests" in source
        else (
            [manifest["evidenceDigest"]]
            if isinstance(manifest.get("evidenceDigest"), str)
            else []
        )
    )
    if not grant_ids or not purposes or not review_digests or not evidence_digests:
        raise RuntimeFailure(
            "taskset_provenance_invalid",
            "The taskset manifest must name permitting grants, purposes, review digests, "
            "and evidence digests.",
        )
    if any(not _is_digest(value) for value in review_digests + evidence_digests):
        raise RuntimeFailure(
            "taskset_provenance_invalid",
            "Taskset review and evidence digests must be SHA-256 digests.",
        )
    aggregate_evidence_digest = "sha256:" + hashlib.sha256(
        _canonical_json_bytes(evidence_digests)
    ).hexdigest()
    declared_evidence_digest = source.get("evidenceDigest")
    if declared_evidence_digest is not None and declared_evidence_digest != aggregate_evidence_digest:
        raise RuntimeFailure(
            "taskset_provenance_invalid",
            "The taskset aggregate evidence digest does not match its evidence digests.",
        )

    export_id = manifest.get("exportId")
    if not isinstance(export_id, str) or not export_id:
        raise RuntimeFailure(
            "taskset_provenance_invalid",
            "The taskset manifest must name its source training export.",
        )
    export_digest = source.get("exportDigest")
    if not _is_digest(export_digest):
        raise RuntimeFailure(
            "taskset_provenance_invalid",
            "The taskset manifest must name its source export digest.",
        )
    return {
        "sourceExportId": export_id,
        "sourceExportDigest": export_digest,
        "grantIds": grant_ids,
        "purposes": purposes,
        "reviewDigests": review_digests,
        "evidenceDigests": evidence_digests,
        "evidenceDigest": aggregate_evidence_digest,
        "tasksetDigest": taskset_digest,
        "retention": _normalize_retention(
            manifest.get("retention"),
            default_mode="delete_on_withdrawal",
        ),
    }


def _taskset_provenance(taskset: TasksetArtifact) -> dict[str, Any]:
    return _manifest_provenance(taskset.taskset.metadata, str(taskset.digest))


def _runtime_copy_id(kind: str, reference: str) -> str:
    return "copy_" + hashlib.sha256(f"{kind}\0{reference}".encode()).hexdigest()[:32]


def _taskset_runtime_copy_ids(taskset_digest: str) -> tuple[str, str]:
    digest = taskset_digest.removeprefix("sha256:")
    return (
        _runtime_copy_id("taskset", f"uploaded:uploaded-taskset:{digest}"),
        _runtime_copy_id("taskset", f"mounted:mounted-taskset:{digest}"),
    )


def _runtime_copy(
    kind: str,
    identity: str,
    reference: str,
    provenance: Mapping[str, Any],
    *,
    scope: RuntimeScope,
    connector: str,
    created_at: Any,
    retention: Mapping[str, Any],
    promotion_state: str = "not_applicable",
    parent_copy_ids: tuple[str, ...] = (),
    use_state: str = "active",
) -> dict[str, Any]:
    return {
        "schemaVersion": RUNTIME_COPY_SCHEMA,
        "id": _runtime_copy_id(kind, identity),
        "kind": kind,
        "scope": {
            "tenantId": scope.tenant_id,
            "repository": scope.repository,
        },
        "sourceTrainingExportId": provenance["sourceExportId"],
        "sourceTrainingExportDigest": provenance.get("sourceExportDigest"),
        "permittingGrantIds": list(provenance.get("grantIds", ())),
        "permittedPurposes": list(provenance.get("purposes", ())),
        "reviewDigests": list(provenance.get("reviewDigests", ())),
        "evidenceDigests": list(provenance.get("evidenceDigests", ())),
        "evidenceDigest": provenance.get("evidenceDigest"),
        "tasksetDigest": provenance["tasksetDigest"],
        "runtimeCopyId": identity,
        "storage": {"connector": connector, "reference": reference},
        "createdAt": _normalize_created_at(created_at),
        "useState": use_state,
        "promotionState": promotion_state,
        "retention": _normalize_retention(retention),
        "parentRuntimeCopyIds": list(parent_copy_ids),
    }


def _normalize_created_at(value: Any) -> str:
    if value is None:
        return _now()
    if not isinstance(value, str):
        raise RuntimeFailure("invalid_input", "createdAt must be an ISO datetime string.")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise RuntimeFailure(
            "invalid_input", "createdAt must be an ISO datetime string."
        ) from None
    if parsed.tzinfo is None:
        raise RuntimeFailure("invalid_input", "createdAt must include a timezone.")
    return (
        parsed.astimezone(timezone.utc)
        .isoformat()
        .replace("+00:00", "Z")
    )


def _disclosure_selectors(selectors: Mapping[str, str]) -> dict[str, str]:
    if not isinstance(selectors, Mapping):
        raise RuntimeFailure("invalid_input", "Disclosure selectors must be an object.")
    allowed = {"exportId", "grantId", "evidenceDigest", "tasksetDigest"}
    selected = {
        key: value
        for key, value in selectors.items()
        if key in allowed and isinstance(value, str) and value
    }
    if not selected or len(selected) != len(selectors):
        raise RuntimeFailure(
            "invalid_input",
            "Name one or more exact exportId, grantId, evidenceDigest, or tasksetDigest selectors.",
        )
    return selected


def _retention_request(retention: Mapping[str, Any] | None) -> dict[str, Any] | None:
    if retention is None:
        return None
    if (
        not isinstance(retention, Mapping)
        or retention.get("mode") != "retain"
        or not isinstance(retention.get("legalReason"), str)
        or not retention["legalReason"].strip()
        or set(retention) - {"mode", "legalReason", "expiresAt"}
    ):
        raise RuntimeFailure(
            "invalid_input",
            "retention must document mode retain and a non-empty legalReason.",
        )
    result = {
        "mode": "retain",
        "legalReason": retention["legalReason"].strip(),
    }
    if "expiresAt" in retention:
        if not isinstance(retention["expiresAt"], str) or not retention["expiresAt"]:
            raise RuntimeFailure("invalid_input", "expiresAt must be a timestamp string.")
        result["expiresAt"] = retention["expiresAt"]
    return _normalize_retention(result)


def _selectors_match_provenance(
    selectors: Mapping[str, str], provenance: Mapping[str, Any]
) -> bool:
    values = {
        "exportId": provenance.get("sourceExportId"),
        "grantId": provenance.get("grantIds", ()),
        "evidenceDigest": provenance.get("evidenceDigest"),
        "tasksetDigest": provenance.get("tasksetDigest"),
    }
    return all(
        selector in values[name]
        if isinstance(values[name], (list, tuple))
        else values[name] == selector
        for name, selector in selectors.items()
    )


def _copy_provenance(copy: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "sourceExportId": copy.get("sourceTrainingExportId"),
        "sourceExportDigest": copy.get("sourceTrainingExportDigest"),
        "grantIds": copy.get("permittingGrantIds", ()),
        "purposes": copy.get("permittedPurposes", ()),
        "reviewDigests": copy.get("reviewDigests", ()),
        "evidenceDigests": copy.get("evidenceDigests", ()),
        "evidenceDigest": copy.get("evidenceDigest"),
        "tasksetDigest": copy.get("tasksetDigest"),
        "retention": copy.get("retention", {}),
    }


def _pending_item(copy: Mapping[str, Any], error: ConnectorError) -> dict[str, Any]:
    return {
        "kind": copy["kind"],
        "runtimeCopyId": _receipt_copy_id(copy),
        "code": error.code,
        "retryable": error.retryable
        or error.category in ("conflict", "deadline_exceeded", "unavailable"),
    }


def _receipt_copy_id(copy: Mapping[str, Any]) -> str:
    value = copy.get("runtimeCopyId")
    return value if isinstance(value, str) and value else str(copy["id"])


def _pending_matches_copy(
    pending: Mapping[str, Any], copy: Mapping[str, Any]
) -> bool:
    return pending.get("runtimeCopyId") in (copy.get("id"), _receipt_copy_id(copy))


def _copy_receipt_item(
    copy: Mapping[str, Any],
    state: str,
    *,
    retention: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    if retention is None and state == "retained":
        saved_retention = copy.get("retention")
        if isinstance(saved_retention, Mapping):
            retention = saved_retention
    item = {
        "kind": copy["kind"],
        "runtimeCopyId": _receipt_copy_id(copy),
        "storage": {
            "connector": copy["storage"]["connector"],
            "reference": copy["storage"]["reference"],
        },
        "state": state,
    }
    if retention is not None:
        item["retention"] = dict(retention)
    return item


def _copy_finalized(copy: Mapping[str, Any]) -> bool:
    state = copy.get("useState")
    if state == "deleted":
        return True
    if state != "retained":
        return False
    return _retention_active(copy.get("retention"))


def _retention_active(retention: Any) -> bool:
    if not isinstance(retention, Mapping):
        return False
    expires_at = retention.get("expiresAt")
    if not isinstance(expires_at, str):
        return True
    try:
        expiry = datetime.fromisoformat(expires_at.replace("Z", "+00:00"))
    except ValueError:
        return False
    return expiry > datetime.now(timezone.utc)


def _is_digest(value: Any) -> bool:
    if not isinstance(value, str):
        return False
    try:
        ContentDigest("sha256", value.removeprefix("sha256:"))
    except ValueError:
        return False
    return value.startswith("sha256:")


def _canonical_json_bytes(value: Any) -> bytes:
    return json.dumps(
        value,
        ensure_ascii=True,
        sort_keys=True,
        separators=(",", ":"),
    ).encode()


def _normalize_retention(
    value: Mapping[str, Any] | None,
    *,
    default_mode: str | None = None,
) -> dict[str, Any]:
    source = value if isinstance(value, Mapping) else {}
    mode = source.get("mode", default_mode)
    if not isinstance(mode, str) or not mode:
        raise RuntimeFailure("invalid_input", "Retention needs a non-empty mode.")
    normalized = {"mode": mode}
    for key in ("reason", "legalReason", "authority", "expiresAt", "deletedAt"):
        candidate = source.get(key)
        if candidate is not None:
            if not isinstance(candidate, str) or not candidate:
                raise RuntimeFailure("invalid_input", f"Retention {key} must be a string.")
            normalized[key] = candidate
    if "retainUntil" in source and "expiresAt" not in normalized:
        candidate = source["retainUntil"]
        if not isinstance(candidate, str) or not candidate:
            raise RuntimeFailure("invalid_input", "Retention retainUntil must be a string.")
        normalized["expiresAt"] = candidate
    for key in ("expiresAt", "deletedAt"):
        candidate = normalized.get(key)
        if candidate is not None:
            try:
                parsed = datetime.fromisoformat(candidate.replace("Z", "+00:00"))
            except ValueError:
                raise RuntimeFailure(
                    "invalid_input",
                    f"Retention {key} must be an ISO datetime.",
                ) from None
            if parsed.tzinfo is None:
                raise RuntimeFailure(
                    "invalid_input",
                    f"Retention {key} must include a timezone.",
                )
            normalized[key] = (
                parsed.astimezone(timezone.utc)
                .isoformat(timespec="microseconds")
                .replace("+00:00", "Z")
            )
    unknown = set(source) - {
        "mode",
        "reason",
        "legalReason",
        "authority",
        "expiresAt",
        "retainUntil",
        "deletedAt",
    }
    if unknown:
        raise RuntimeFailure("invalid_input", "Retention has unsupported fields.")
    return normalized


def _taskset_bundle(
    digest: ContentDigest, request: Mapping[str, Any]
) -> TasksetBundle:
    if set(request) != {"schemaVersion", "manifest", "tasks", "images"}:
        raise RuntimeFailure(
            "invalid_input",
            "The taskset upload must contain schemaVersion, manifest, tasks, and images.",
        )
    if request.get("schemaVersion") != TASKSET_UPLOAD_SCHEMA:
        raise RuntimeFailure(
            "taskset_schema_unsupported",
            f"schemaVersion must be {TASKSET_UPLOAD_SCHEMA}.",
        )
    manifest = request.get("manifest")
    tasks = request.get("tasks")
    images = request.get("images")
    if (
        not isinstance(manifest, dict)
        or not isinstance(tasks, list)
        or not tasks
        or not all(isinstance(task, dict) for task in tasks)
        or not isinstance(images, list)
        or not images
    ):
        raise RuntimeFailure(
            "invalid_input",
            "The taskset upload needs one manifest, at least one task, and at least one image.",
        )
    decoded = []
    for image in images:
        if not isinstance(image, dict) or set(image) != {
            "path",
            "mediaType",
            "digest",
            "dataBase64",
        }:
            raise RuntimeFailure(
                "invalid_input",
                "Each taskset image needs path, mediaType, digest, and dataBase64.",
            )
        try:
            encoded = image["dataBase64"]
            if (
                not isinstance(encoded, str)
                or len(encoded) > 4 * ((MAX_IMAGE_BYTES + 2) // 3)
            ):
                raise ValueError
            image_digest = ContentDigest(
                "sha256", str(image["digest"]).removeprefix("sha256:")
            )
            data = base64.b64decode(encoded, validate=True)
            if len(data) > MAX_IMAGE_BYTES:
                raise ValueError
            decoded.append(
                TasksetImage(
                    path=image["path"],
                    media_type=image["mediaType"],
                    digest=image_digest,
                    data=data,
                )
            )
        except (ValueError, TypeError, binascii.Error):
            raise RuntimeFailure(
                "invalid_input",
                "A taskset image has an invalid path, media type, digest, or base64 payload.",
            ) from None
    try:
        return TasksetBundle(manifest, tuple(tasks), tuple(decoded), digest)
    except ValueError as error:
        raise RuntimeFailure("invalid_input", str(error)) from None


def _check_limits(
    max_updates: int,
    max_seconds: float,
    max_credits: float,
    budget_mode: str,
) -> None:
    if (
        isinstance(max_updates, bool)
        or not isinstance(max_updates, int)
        or not MIN_UPDATES <= max_updates <= MAX_UPDATES
    ):
        raise RuntimeFailure(
            "invalid_limit", f"maxUpdates must be an integer from {MIN_UPDATES} to {MAX_UPDATES}."
        )
    if (
        isinstance(max_seconds, bool)
        or not isinstance(max_seconds, (int, float))
        or not MIN_SECONDS <= max_seconds <= MAX_SECONDS
    ):
        raise RuntimeFailure(
            "invalid_limit", f"maxSeconds must be from {MIN_SECONDS} to {MAX_SECONDS}."
        )
    if (
        isinstance(max_credits, bool)
        or not isinstance(max_credits, (int, float))
        or not MIN_CREDITS <= max_credits <= MAX_CREDITS
    ):
        raise RuntimeFailure(
            "invalid_limit",
            f"maxCredits must be from {MIN_CREDITS} to {MAX_CREDITS}.",
        )
    if budget_mode not in BUDGET_MODES:
        raise RuntimeFailure(
            "invalid_input",
            f"budgetMode must be one of {', '.join(BUDGET_MODES)}.",
        )


def _expected_generation(value: Any) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise RuntimeFailure(
            "invalid_input", "expectedGeneration must be a non-negative integer."
        )
    return value


def _validated_training_usage(
    result: TrainingResult,
    context: OperationContext,
    connector: TrainingConnector,
) -> tuple[Usage, ...]:
    usage = tuple(result.usage)
    if not usage:
        raise RuntimeFailure(
            "usage_missing",
            "The training connector did not return authoritative usage.",
            500,
        )
    for item in usage:
        if (
            not isinstance(item, Usage)
            or item.operation_id != context.operation_id
            or item.scope != context.scope
            or item.connector != connector.name
            or item.source == "estimate"
            or item.cost is None
            or not isinstance(item.currency, str)
            or not item.currency.strip()
        ):
            raise RuntimeFailure(
                "usage_invalid",
                "The training connector returned invalid usage attribution.",
                500,
            )
    return usage


def _enforce_training_budget(
    usage: tuple[Usage, ...],
    context: OperationContext,
) -> None:
    if context.budget_mode == "hard":
        credit_usage = [
            item
            for item in usage
            if item.kind == "training_credits" and item.unit == "credits"
        ]
        if not credit_usage:
            raise RuntimeFailure(
                "usage_invalid",
                "The training connector did not report measured credit usage.",
                500,
            )
        total = sum(item.quantity for item in credit_usage)
        if context.max_credits is None or total > context.max_credits:
            raise RuntimeFailure(
                "credit_budget_exceeded",
                "The training connector exceeded maxCredits.",
                409,
            )


def _public_usage(usage: Usage) -> dict[str, Any]:
    return {
        "connector": usage.connector,
        "kind": usage.kind,
        "quantity": usage.quantity,
        "unit": usage.unit,
        "cost": usage.cost,
        "currency": usage.currency,
        "source": usage.source,
        "metadata": dict(usage.metadata),
    }


def _check_request(request: Mapping[str, Any]) -> None:
    if not isinstance(request, Mapping):
        raise RuntimeFailure("invalid_input", "The evaluation request must be an object.")
    if not isinstance(request.get("state"), Mapping):
        raise RuntimeFailure("invalid_input", "The evaluation request state must be an object.")
    images = request.get("images")
    if not isinstance(images, list) or not images or not all(
        isinstance(image, str) and image.startswith("data:image/") for image in images
    ):
        raise RuntimeFailure(
            "invalid_input", "The evaluation request images must be image data URIs."
        )
    questions = request.get("questions")
    if not isinstance(questions, Mapping) or not questions:
        raise RuntimeFailure(
            "invalid_input", "The evaluation request questions must be a non-empty object."
        )
    has_noul = False
    for key, question in questions.items():
        if not isinstance(key, str) or not _QUESTION_KEY.fullmatch(key):
            raise RuntimeFailure("invalid_input", "Each question needs a valid key.")
        if not isinstance(question, Mapping):
            raise RuntimeFailure("invalid_input", f"Question {key} must be an object.")
        unknown = set(question) - {"type", "instructions", "criteria", "learning_text"}
        if unknown:
            raise RuntimeFailure("invalid_input", f"Question {key} has unknown fields.")
        kind = question.get("type")
        instructions = question.get("instructions")
        criteria = question.get("criteria")
        if (
            kind not in ("noul", "choice", "score")
            or not isinstance(instructions, str)
            or not instructions.strip()
        ):
            raise RuntimeFailure("invalid_input", f"Question {key} is not valid.")
        if "learning_text" in question and (
            kind != "noul"
            or not isinstance(question["learning_text"], str)
            or not question["learning_text"].strip()
        ):
            raise RuntimeFailure("invalid_input", f"Question {key} has invalid learning text.")
        if kind == "noul":
            has_noul = True
            if "criteria" in question and not (
                isinstance(criteria, Mapping)
                and set(criteria) <= {"true", "false"}
                and all(isinstance(text, str) for text in criteria.values())
            ):
                raise RuntimeFailure("invalid_input", f"Question {key} has invalid criteria.")
        elif kind == "choice":
            if not isinstance(criteria, Mapping) or not 2 <= len(criteria) <= 255:
                raise RuntimeFailure("invalid_input", f"Question {key} needs 2 to 255 options.")
            if any(
                not isinstance(option, str)
                or not _QUESTION_KEY.fullmatch(option)
                or not isinstance(text, str)
                for option, text in criteria.items()
            ):
                raise RuntimeFailure("invalid_input", f"Question {key} has invalid options.")
        elif not (
            isinstance(criteria, list)
            and 2 <= len(criteria) <= 10
            and all(isinstance(level, str) for level in criteria)
        ):
            raise RuntimeFailure("invalid_input", f"Question {key} needs 2 to 10 score levels.")
    if not has_noul:
        raise RuntimeFailure(
            "invalid_input", "The evaluation request needs at least one yes-or-no question."
        )


def _valid_yes_no(value: Any) -> bool:
    if not isinstance(value, Mapping) or any(key not in ("yes", "no") for key in value):
        return False
    yes, no = value.get("yes", 0), value.get("no", 0)
    return (
        not isinstance(yes, bool)
        and not isinstance(no, bool)
        and isinstance(yes, (int, float))
        and isinstance(no, (int, float))
        and math.isfinite(yes)
        and math.isfinite(no)
        and 0 <= yes <= 1
        and 0 <= no <= 1
        and abs(yes + no - 1) <= 0.001
        and yes + no > 0
    )


def _backend_request(request: Mapping[str, Any]) -> dict[str, Any]:
    """Project validated input to the data-only contract the local fixture backend needs.

    Free-form state, instructions, learning text, and option descriptions remain outside backend
    execution. A later model backend must define and secure its own text-bearing input contract.
    """
    return {
        "images": list(request["images"]),
        "questions": {
            key: (
                {"type": "noul"}
                if question["type"] == "noul"
                else {
                    "type": question["type"],
                    "criteria": (
                        list(question["criteria"])
                        if question["type"] == "choice"
                        else len(question["criteria"])
                    ),
                }
            )
            for key, question in request["questions"].items()
        },
    }


def _checked_id(value: str, prefix: str) -> str:
    if (
        not isinstance(value, str)
        or not value.startswith(prefix)
        or not value[len(prefix) :].isalnum()
    ):
        raise RuntimeFailure("invalid_input", f"The id must start with {prefix}.")
    return value


def _read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def _json_bytes(value: Any) -> bytes:
    return (
        json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(",", ":")) + "\n"
    ).encode()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")


def _check_deadline(deadline: float) -> None:
    if time.monotonic() > deadline:
        raise RuntimeFailure("job_timed_out", "The bounded training job reached maxSeconds.")


def _runtime_connector_failure(error: ConnectorError) -> RuntimeFailure:
    status = {
        "invalid_input": 400,
        "unauthorized": 503,
        "not_found": 404,
        "conflict": 409,
        "cancelled": 409,
        "integrity": 500,
        "deadline_exceeded": 504,
        "unavailable": 503,
        "internal": 500,
    }[error.category]
    return RuntimeFailure(error.code, "Connector operation failed.", status)


def _durable_job_error(error: Exception) -> str:
    if isinstance(error, RuntimeFailure):
        return {
            "job_timed_out": "The bounded training job reached its deadline.",
            "taskset_changed": "The taskset changed after this job was submitted.",
            "backend_failed": "Backend operation failed.",
        }.get(error.code, "The training job failed.")
    if isinstance(error, ConnectorError):
        return "Connector operation failed."
    return "Backend operation failed."


def _run_backend(
    connector: TrainingConnector,
    taskset: Taskset,
    work_directory: Path,
    *,
    expected_taskset_digest: str,
    max_updates: int,
    context: OperationContext,
    credential: Credential | None,
) -> TrainingResult:
    """Run backend code in a child that the runtime can stop at the job deadline."""
    process_context = _process_context()
    cancellation_event = process_context.Event()
    result_path = work_directory / "result.pickle"
    process = process_context.Process(
        target=_backend_process,
        args=(
            str(result_path),
            connector,
            str(taskset.directory),
            expected_taskset_digest,
            str(work_directory),
            max_updates,
            context.operation_id,
            context.idempotency_key,
            context.scope,
            context.owner,
            context.deadline,
            context.max_credits,
            context.budget_mode,
            credential,
            cancellation_event,
        ),
        name=f"replica-{connector.name}-job",
    )
    process.start()
    timed_out = False
    try:
        while process.is_alive():
            if context.cancellation.requested:
                cancellation_event.set()
                process.join(5)
                context.cancellation.raise_if_requested()
            remaining = context.deadline - time.monotonic()
            if remaining <= 0:
                timed_out = True
                break
            process.join(min(0.05, remaining))
        if process.is_alive():
            cancellation_event.set()
            process.join(5)
        if timed_out:
            if process.is_alive():
                _stop_process(process)
            raise RuntimeFailure(
                "job_timed_out", "The bounded training job reached maxSeconds."
            )
        if time.monotonic() >= context.deadline:
            raise RuntimeFailure(
                "job_timed_out", "The bounded training job reached maxSeconds."
            )
        try:
            with result_path.open("rb") as handle:
                kind, payload = pickle.load(handle)
        except (FileNotFoundError, EOFError, OSError, pickle.UnpicklingError):
            raise RuntimeFailure(
                "backend_failed",
                f"The training worker exited without a result (exit code {process.exitcode}).",
                500,
            ) from None
        if kind == "runtime_error":
            code, message, status = payload
            raise RuntimeFailure(code, message, status)
        if kind == "connector_error":
            code, message, category, retryable = payload
            raise ConnectorError(
                code,
                message,
                category=category,
                retryable=retryable,
            )
        if kind == "error":
            raise RuntimeFailure("backend_failed", payload, 500)
        _check_deadline(context.deadline)
        return payload
    finally:
        if process.is_alive():
            _stop_process(process)


def _backend_process(
    result_path: str,
    connector: TrainingConnector,
    taskset_directory: str,
    expected_taskset_digest: str,
    work_directory: str,
    max_updates: int,
    operation_id: str,
    idempotency_key: str,
    scope: RuntimeScope,
    owner: RuntimeOwner,
    deadline: float,
    max_credits: float | None,
    budget_mode: str,
    credential: Credential | None,
    cancellation_event: Any,
) -> None:
    """Load task data afresh and run one serializable connector in a spawned child process."""
    try:
        taskset = load_taskset(taskset_directory)
        if str(taskset_digest(taskset)) != expected_taskset_digest:
            raise RuntimeFailure(
                "taskset_changed",
                "The taskset changed after this job was submitted.",
                409,
            )
        context = OperationContext(
            operation_id=operation_id,
            idempotency_key=idempotency_key,
            scope=scope,
            owner=owner,
            deadline=deadline,
            cancellation=Cancellation(cancellation_event),
            max_credits=max_credits,
            budget_mode=budget_mode,
        )
        result = connector.train(
            taskset,
            Path(work_directory),
            max_updates=max_updates,
            context=context,
            credential=credential,
        )
        outcome = ("ok", result)
    except Exception as error:
        if isinstance(error, RuntimeFailure):
            outcome = ("runtime_error", (error.code, str(error), error.status))
        elif isinstance(error, ConnectorError):
            outcome = (
                "connector_error",
                (
                    error.code,
                    "Connector operation failed.",
                    error.category,
                    error.retryable,
                ),
            )
        else:
            outcome = ("error", "Backend operation failed.")
    temporary = Path(result_path).with_name(f".{Path(result_path).name}.{uuid.uuid4().hex}")
    try:
        with temporary.open("xb") as handle:
            pickle.dump(outcome, handle)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, result_path)
    finally:
        temporary.unlink(missing_ok=True)


def _stop_process(process: Any) -> None:
    process.terminate()
    process.join(0.1)
    if process.is_alive():
        process.kill()
        process.join(0.1)


def _process_context() -> Any:
    """Use spawn when installed; source-only tests bootstrap an alias that spawn cannot import."""
    try:
        importlib.metadata.distribution("replica-brand-check")
        installed_distribution = True
    except importlib.metadata.PackageNotFoundError:
        installed_distribution = False
    spec = importlib.util.find_spec("replica_brand_check")
    installed = (
        installed_distribution
        or (
            spec is not None
            and spec.origin is not None
            and Path(spec.origin).parent.name == "replica_brand_check"
        )
    )
    return multiprocessing.get_context("spawn" if installed else "fork")


def _run_inference(
    connector: InferenceConnector,
    adapter: Path,
    request: Mapping[str, Any],
    *,
    work_directory: Path,
    context: OperationContext,
    credential: Credential | None,
) -> Mapping[str, Any]:
    """Run inference in a child that the runtime can stop at the request deadline."""
    process_context = _process_context()
    result_path = work_directory / "result.pickle"
    process = process_context.Process(
        target=_inference_process,
        args=(
            str(result_path),
            connector,
            str(adapter),
            dict(request),
            context.operation_id,
            context.idempotency_key,
            context.scope,
            context.owner,
            context.deadline,
            credential,
        ),
        name=f"replica-{connector.name}-inference",
    )
    process.start()
    try:
        while process.is_alive():
            context.cancellation.raise_if_requested()
            remaining = context.deadline - time.monotonic()
            if remaining <= 0:
                break
            process.join(min(0.05, remaining))
        if process.is_alive():
            context.cancellation.cancel()
            _stop_process(process)
            raise RuntimeFailure(
                "inference_timed_out",
                "The inference operation reached its deadline.",
                504,
            )
        try:
            with result_path.open("rb") as handle:
                kind, payload = pickle.load(handle)
        except (FileNotFoundError, EOFError, OSError, pickle.UnpicklingError):
            raise RuntimeFailure(
                "inference_failed",
                f"The inference worker exited without a result (exit code {process.exitcode}).",
                500,
            ) from None
        if kind == "runtime_error":
            code, message, status = payload
            raise RuntimeFailure(code, message, status)
        if kind == "connector_error":
            code, message, category, retryable = payload
            raise ConnectorError(
                code,
                message,
                category=category,
                retryable=retryable,
            )
        if kind == "error":
            raise RuntimeFailure("inference_failed", payload, 500)
        if time.monotonic() > context.deadline:
            context.cancellation.cancel()
            raise RuntimeFailure(
                "inference_timed_out",
                "The inference operation reached its deadline.",
                504,
            )
        return payload
    finally:
        result_path.unlink(missing_ok=True)
        if process.is_alive():
            _stop_process(process)


def _inference_process(
    result_path: str,
    connector: InferenceConnector,
    adapter: str,
    request: Mapping[str, Any],
    operation_id: str,
    idempotency_key: str,
    scope: RuntimeScope,
    owner: RuntimeOwner,
    deadline: float,
    credential: Credential | None,
) -> None:
    """Run one serializable inference connector in a terminable child process."""
    try:
        context = OperationContext(
            operation_id=operation_id,
            idempotency_key=idempotency_key,
            scope=scope,
            owner=owner,
            deadline=deadline,
            cancellation=Cancellation(),
        )
        result = connector.predict(
            Path(adapter),
            request,
            context=context,
            credential=credential,
        )
        outcome = ("ok", result)
    except Exception as error:
        if isinstance(error, RuntimeFailure):
            outcome = ("runtime_error", (error.code, str(error), error.status))
        elif isinstance(error, ConnectorError):
            outcome = (
                "connector_error",
                (
                    error.code,
                    "Connector operation failed.",
                    error.category,
                    error.retryable,
                ),
            )
        else:
            outcome = ("error", "Inference operation failed.")
    result = Path(result_path)
    temporary = result.with_name(f".{result.name}.{uuid.uuid4().hex}")
    try:
        with temporary.open("xb") as handle:
            pickle.dump(outcome, handle)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, result)
    finally:
        temporary.unlink(missing_ok=True)
