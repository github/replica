"""Private single-node implementations of the decision-runtime connector contracts."""

from __future__ import annotations

import hashlib
import hmac
import json
import math
import os
import re
import shutil
import threading
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping, Sequence

from .connectors import (
    Artifact,
    Candidate,
    ConnectorError,
    ContentDigest,
    Credential,
    CredentialConnector,
    JobLease,
    OperationContext,
    ObservabilityConnector,
    Promotion,
    RuntimeConnectors,
    RuntimeOwner,
    RuntimeScope,
    TasksetArtifact,
    TasksetBundle,
    TrainingResult,
    Usage,
    check_context,
)
from .taskset import Taskset, TasksetError, load_taskset

try:
    import fcntl
except ImportError:  # pragma: no cover - the local bundle supports Unix hosts and containers.
    fcntl = None

_LOCAL_IDENTIFIER = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$")


def _json_data(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {key: _json_data(member) for key, member in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_data(member) for member in value]
    return value


def _json_bytes(value: Any) -> bytes:
    return (
        json.dumps(
            _json_data(value),
            ensure_ascii=True,
            sort_keys=True,
            separators=(",", ":"),
        )
        + "\n"
    ).encode()


def _digest(data: bytes) -> ContentDigest:
    return ContentDigest("sha256", hashlib.sha256(data).hexdigest())


def taskset_digest(taskset: Taskset) -> ContentDigest:
    """Return the stable identity used by the existing local runtime."""
    identity = {
        "manifest": _json_data(taskset.metadata),
        "tasks": [
            {
                "id": task.id,
                "split": task.split,
                "state": _json_data(task.state),
                "images": [
                    {
                        "role": image.role,
                        "path": image.name,
                        "mediaType": image.media_type,
                        "digest": image.digest,
                        "size": image.size,
                        "theme": image.theme,
                    }
                    for image in task.images
                ],
                "questions": {
                    key: _json_data(question.spec)
                    for key, question in task.questions.items()
                },
                "labels": _json_data(task.labels),
                "provenance": _json_data(task.provenance),
            }
            for task in taskset.tasks
        ],
    }
    return _digest(_json_bytes(identity))


def _candidate_content_digest(
    manifest: Mapping[str, Any],
    artifacts: Sequence[Artifact],
) -> ContentDigest:
    identity = hashlib.sha256()
    identity.update(_json_bytes(manifest))
    for artifact in artifacts:
        identity.update(b"\0")
        identity.update(
            _json_bytes(
                {
                    "digest": str(artifact.digest),
                    "mediaType": artifact.media_type,
                    "metadata": artifact.metadata,
                }
            )
        )
        identity.update(b"\0")
        identity.update(artifact.data)
    return ContentDigest("sha256", identity.hexdigest())


def _write_json_atomic(path: Path, value: Any, *, mode: int = 0o600) -> None:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(path.parent, 0o700)
    temporary = path.with_name(f".{path.name}.{uuid.uuid4().hex}")
    try:
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode)
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(_json_bytes(value))
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
        _sync_directory(path.parent)
    finally:
        temporary.unlink(missing_ok=True)


def _write_immutable(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(path.parent, 0o700)
    temporary = path.with_name(f".{path.name}.{uuid.uuid4().hex}")
    try:
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o400)
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.link(temporary, path)
        _sync_directory(path.parent)
    finally:
        temporary.unlink(missing_ok=True)


def _sync_directory(directory: Path) -> None:
    descriptor = os.open(directory, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def _read_object(path: Path, *, code: str, message: str) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise ConnectorError(code, message, category="not_found") from None
    except (OSError, ValueError):
        raise ConnectorError(
            "local_state_damaged",
            f"{path.name} is not valid local connector state.",
            category="integrity",
        ) from None
    if not isinstance(value, dict):
        raise ConnectorError(
            "local_state_damaged",
            f"{path.name} is not a JSON object.",
            category="integrity",
        )
    return value


def _scope_key(scope: RuntimeScope) -> str:
    return hashlib.sha256(
        f"{scope.tenant_id}\0{scope.repository}".encode()
    ).hexdigest()


def _checked_identifier(value: str, kind: str) -> str:
    if not isinstance(value, str) or not _LOCAL_IDENTIFIER.fullmatch(value):
        raise ConnectorError(
            f"{kind}_id_invalid",
            f"The {kind} ID is not valid for local storage.",
            category="invalid_input",
        )
    return value


def _taskset_reference_identity(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    for prefix in ("taskset:", "uploaded-taskset:", "mounted-taskset:"):
        if value.startswith(prefix):
            digest = value.removeprefix(prefix)
            try:
                return ContentDigest("sha256", digest).value
            except ValueError:
                return None
    return None


class _ScopedConnector:
    def __init__(self, scope: RuntimeScope):
        self.scope = scope

    def _check(self, context: OperationContext, *, hide: bool = False) -> None:
        check_context(context)
        if context.scope != self.scope:
            raise ConnectorError(
                "scoped_record_not_found" if hide else "scope_unauthorized",
                "The requested record was not found."
                if hide
                else "The operation scope does not match this local connector bundle.",
                category="not_found" if hide else "unauthorized",
            )


class LocalTasksetConnector(_ScopedConnector):
    """Register and resolve private immutable tasksets for one runtime scope."""

    def __init__(
        self,
        root: Path,
        taskset_directory: str | os.PathLike[str] | None,
        scope: RuntimeScope,
    ):
        super().__init__(scope)
        self.root = root / "tasksets"
        self.idempotency = self.root / ".idempotency"
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.idempotency.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(self.root, 0o700)
        os.chmod(self.idempotency, 0o700)
        self._lock = threading.RLock()
        self.recover_staging()
        self.taskset = None
        self.digest = None
        self.reference = None
        self._mounted: dict[str, Taskset] = {}
        if taskset_directory is not None:
            self.taskset = load_taskset(taskset_directory)
            self.digest = taskset_digest(self.taskset)
            self.reference = f"mounted-taskset:{self.digest.value}"
            self._mounted[self.reference] = self.taskset

    def recover_staging(self) -> None:
        """Remove abandoned registration data before privacy completion."""
        with self._lock:
            for staging in self.root.glob(".register-*"):
                try:
                    shutil.rmtree(staging)
                    _sync_directory(self.root)
                except OSError as error:
                    raise ConnectorError(
                        "taskset_staging_unavailable",
                        "Staged taskset data could not be removed.",
                        category="unavailable",
                        retryable=True,
                    ) from error
            for deleting in self.root.glob(".delete-*"):
                try:
                    shutil.rmtree(deleting)
                    _sync_directory(self.root)
                except OSError as error:
                    raise ConnectorError(
                        "taskset_delete_unavailable",
                        "A partially deleted taskset could not be removed.",
                        category="unavailable",
                        retryable=True,
                    ) from error

    def has_other_registration(
        self,
        reference: str,
        *,
        context: OperationContext,
    ) -> bool:
        """Return whether a successful retry record claims this taskset."""
        self._check(context)
        identity = _taskset_reference_identity(reference)
        for path in self.idempotency.iterdir():
            if not path.is_file():
                continue
            saved = _read_object(
                path,
                code="taskset_idempotency_not_found",
                message="The taskset retry record was not found.",
            )
            if _taskset_reference_identity(saved.get("reference")) == identity:
                return True
        return False

    def delete_if_unclaimed(
        self,
        reference: str,
        *,
        context: OperationContext,
    ) -> bool:
        """Delete a failed registration only when no other retry record claims it."""
        self._check(context)
        with self._lock:
            if self.has_other_registration(
                reference,
                context=context,
            ):
                return False
            return self.delete(reference, context)

    def register(
        self, bundle: TasksetBundle, context: OperationContext
    ) -> TasksetArtifact:
        self._check(context)
        claimed_digest = bundle.digest
        ordered_images = sorted(bundle.images, key=lambda image: image.path)
        request_identity = hashlib.sha256()
        request_identity.update(
            _json_bytes(
                {
                    "digest": str(claimed_digest) if claimed_digest else None,
                    "manifest": bundle.manifest,
                    "tasks": bundle.tasks,
                    "images": [
                        {
                            "path": image.path,
                            "mediaType": image.media_type,
                            "digest": str(image.digest),
                        }
                        for image in ordered_images
                    ],
                }
            )
        )
        for image in ordered_images:
            request_identity.update(b"\0")
            request_identity.update(image.data)
        request_digest = ContentDigest("sha256", request_identity.hexdigest())
        idempotency_path = self.idempotency / hashlib.sha256(
            context.idempotency_key.encode()
        ).hexdigest()
        with self._lock:
            if idempotency_path.exists():
                saved = _read_object(
                    idempotency_path,
                    code="taskset_idempotency_not_found",
                    message="The taskset retry record was not found.",
                )
                if saved.get("requestDigest") != str(request_digest):
                    raise ConnectorError(
                        "idempotency_conflict",
                        "The idempotency key was reused with different input.",
                        category="conflict",
                    )
            staging = self.root / f".register-{uuid.uuid4().hex}"
            destination: Path | None = None
            try:
                check_context(context)
                staging.mkdir(mode=0o700)
                _materialize_taskset_bundle(staging, bundle, context)
                taskset = load_taskset(staging)
                check_context(context)
                actual = taskset_digest(taskset)
                if claimed_digest is not None and actual != claimed_digest:
                    claimed_reference = f"mounted-taskset:{claimed_digest.value}"
                    immutable = (
                        claimed_reference in self._mounted
                        or (self.root / claimed_digest.value).exists()
                    )
                    raise ConnectorError(
                        "taskset_immutable" if immutable else "taskset_digest_mismatch",
                        "The taskset digest already identifies different content."
                        if immutable
                        else "The taskset contents do not match the claimed digest.",
                        category="conflict" if immutable else "invalid_input",
                    )
                reference = f"uploaded-taskset:{actual.value}"
                destination = self.root / actual.value
                if destination.exists():
                    existing = self.resolve(reference, context)
                    if not idempotency_path.exists():
                        check_context(context)
                        _write_immutable(
                            idempotency_path,
                            _json_bytes(
                                {
                                    "reference": reference,
                                    "requestDigest": str(request_digest),
                                }
                            ),
                        )
                    return existing
                check_context(context)
                os.replace(staging, destination)
                _sync_directory(self.root)
                if not idempotency_path.exists():
                    _write_immutable(
                        idempotency_path,
                        _json_bytes(
                            {
                                "reference": reference,
                                "requestDigest": str(request_digest),
                            }
                        ),
                    )
            except TasksetError as error:
                raise ConnectorError(
                    "taskset_invalid",
                    str(error),
                    category="invalid_input",
                ) from None
            except OSError as error:
                raise ConnectorError(
                    "taskset_registration_unavailable",
                    (
                        "The taskset registration may have committed and needs recovery."
                        if destination is not None and destination.exists()
                        else "The taskset registration could not be stored."
                    ),
                    category="unavailable",
                    retryable=True,
                ) from error
            finally:
                if staging.exists():
                    try:
                        shutil.rmtree(staging)
                    except OSError as error:
                        raise ConnectorError(
                            "taskset_staging_unavailable",
                            "Staged taskset data could not be removed.",
                            category="unavailable",
                            retryable=True,
                        ) from error
        return TasksetArtifact(reference, actual, load_taskset(destination), created=True)

    def resolve(self, reference: str, context: OperationContext) -> TasksetArtifact:
        self._check(context, hide=True)
        if reference.startswith(("taskset:", "uploaded-taskset:")):
            value = reference.split(":", 1)[1]
            directory = self.root / value
            try:
                digest = ContentDigest("sha256", value)
            except ValueError:
                digest = None
            if digest is not None and directory.is_dir():
                try:
                    taskset = load_taskset(directory)
                except TasksetError:
                    raise ConnectorError(
                        "taskset_damaged",
                        "The taskset no longer matches its immutable identity.",
                        category="integrity",
                    ) from None
                if taskset_digest(taskset) != digest:
                    raise ConnectorError(
                        "taskset_damaged",
                        "The taskset no longer matches its immutable identity.",
                        category="integrity",
                    )
                return TasksetArtifact(reference, digest, taskset)
            if reference.startswith("taskset:"):
                mounted_reference = f"mounted-taskset:{value}"
                mounted = self._mounted.get(mounted_reference)
                if mounted is not None:
                    return self.resolve(mounted_reference, context)
        if reference.startswith("mounted-taskset:"):
            mounted = self._mounted.get(reference)
            if mounted is None:
                raise ConnectorError(
                    "taskset_not_found",
                    "The taskset was not found.",
                    category="not_found",
                )
            try:
                mounted = load_taskset(mounted.directory)
            except TasksetError:
                raise ConnectorError(
                    "taskset_damaged",
                    "The taskset no longer matches its immutable identity.",
                    category="integrity",
                ) from None
            digest = taskset_digest(mounted)
            if reference != f"mounted-taskset:{digest.value}":
                raise ConnectorError(
                    "taskset_damaged",
                    "The mounted taskset no longer matches its immutable identity.",
                    category="integrity",
                )
            return TasksetArtifact(reference, digest, mounted)
        if not reference.startswith(("taskset:", "uploaded-taskset:")):
            raise ConnectorError(
                "taskset_not_found",
                "The taskset was not found.",
                category="not_found",
            )
        value = reference.split(":", 1)[1]
        directory = self.root / value
        try:
            digest = ContentDigest("sha256", value)
        except ValueError:
            raise ConnectorError(
                "taskset_not_found",
                "The taskset was not found.",
                category="not_found",
            ) from None
        if not directory.is_dir():
            raise ConnectorError(
                "taskset_not_found",
                "The taskset was not found.",
                category="not_found",
            )
        try:
            taskset = load_taskset(directory)
        except TasksetError:
            raise ConnectorError(
                "taskset_damaged",
                "The taskset no longer matches its immutable identity.",
                category="integrity",
            ) from None
        if taskset_digest(taskset) != digest:
            raise ConnectorError(
                "taskset_damaged",
                "The taskset no longer matches its immutable identity.",
                category="integrity",
            )
        return TasksetArtifact(reference, digest, taskset)

    def delete(self, reference: str, context: OperationContext) -> bool:
        """Delete one uploaded taskset; mounted tasksets remain operator-owned."""
        self._check(context, hide=True)
        if reference.startswith("mounted-taskset:"):
            raise ConnectorError(
                "taskset_retention_required",
                "A mounted taskset remains under operator-controlled retention.",
                category="conflict",
            )
        if reference.startswith("uploaded-taskset:"):
            value = reference.removeprefix("uploaded-taskset:")
        elif reference.startswith("taskset:"):
            value = reference.removeprefix("taskset:")
            if (
                not (self.root / value).exists()
                and f"mounted-taskset:{value}" in self._mounted
            ):
                raise ConnectorError(
                    "taskset_retention_required",
                    "A mounted taskset remains under operator-controlled retention.",
                    category="conflict",
                )
        else:
            raise ConnectorError(
                "taskset_not_found",
                "The taskset was not found.",
                category="not_found",
            )
        try:
            digest = ContentDigest("sha256", value)
        except ValueError:
            raise ConnectorError(
                "taskset_not_found",
                "The taskset was not found.",
                category="not_found",
            ) from None
        directory = self.root / digest.value
        deleting = self.root / f".delete-{digest.value}"
        with self._lock:
            if not directory.exists() and not deleting.exists():
                return False
            try:
                if directory.exists():
                    os.replace(directory, deleting)
                    _sync_directory(self.root)
                shutil.rmtree(deleting)
                _sync_directory(self.root)
            except OSError as error:
                raise ConnectorError(
                    "taskset_delete_unavailable",
                    "The taskset could not be deleted.",
                    category="unavailable",
                    retryable=True,
                ) from error
        return True

    def list(self, context: OperationContext) -> Sequence[TasksetArtifact]:
        self._check(context)
        records = []
        for directory in sorted(self.root.iterdir()):
            if not directory.is_dir() or directory.name.startswith("."):
                continue
            records.append(
                self.resolve(f"uploaded-taskset:{directory.name}", context)
            )
        for reference in sorted(self._mounted):
            records.append(self.resolve(reference, context))
        return tuple(records)

    def list_manifests(self, context: OperationContext) -> Sequence[Mapping[str, Any]]:
        self._check(context)
        records = []
        for directory in sorted(self.root.iterdir()):
            if not directory.is_dir() or directory.name.startswith("."):
                continue
            manifest = _read_object(
                directory / "taskset.json",
                code="taskset_not_found",
                message="The taskset was not found.",
            )
            records.append(
                {
                    "reference": f"uploaded-taskset:{directory.name}",
                    "digest": f"sha256:{directory.name}",
                    "manifest": manifest,
                    "mounted": False,
                }
            )
        for reference, taskset in sorted(self._mounted.items()):
            records.append(
                {
                    "reference": reference,
                    "digest": str(taskset_digest(taskset)),
                    "manifest": dict(taskset.metadata),
                    "mounted": True,
                }
            )
        return tuple(records)


def _materialize_taskset_bundle(
    directory: Path, bundle: TasksetBundle, context: OperationContext
) -> None:
    check_context(context)
    paths = [_taskset_image_parts(image.path) for image in bundle.images]
    reserved = {("taskset.json",), ("tasks.jsonl",)}
    for parts in paths:
        if parts in reserved:
            raise ConnectorError(
                "taskset_image_path_invalid",
                "A taskset image path conflicts with a taskset data file.",
                category="invalid_input",
            )
    path_set = set(paths)
    if len(path_set) != len(paths) or any(
        parts[:index] in path_set
        for parts in path_set
        for index in range(1, len(parts))
    ):
        raise ConnectorError(
            "taskset_image_conflict",
            "Taskset image paths must not repeat or collide as files and directories.",
            category="invalid_input",
        )
    _write_immutable(directory / "taskset.json", _json_bytes(bundle.manifest))
    check_context(context)
    _write_immutable(
        directory / "tasks.jsonl",
        b"".join(_json_bytes(task) for task in bundle.tasks),
    )
    expected: dict[str, tuple[str, str]] = {}
    for task in bundle.tasks:
        images = task.get("images") if isinstance(task, Mapping) else None
        if not isinstance(images, list):
            continue
        for image in images:
            if not isinstance(image, Mapping):
                continue
            path = image.get("path")
            media_type = image.get("mediaType")
            digest = image.get("digest")
            if not all(isinstance(value, str) for value in (path, media_type, digest)):
                continue
            identity = (media_type, digest)
            prior = expected.get(path)
            if prior is not None and prior != identity:
                raise ConnectorError(
                    "taskset_image_conflict",
                    "A taskset image path has inconsistent metadata.",
                    category="invalid_input",
                )
            expected[path] = identity
    seen: dict[str, Any] = {}
    for image, parts in zip(bundle.images, paths, strict=True):
        check_context(context)
        if _digest(image.data) != image.digest:
            raise ConnectorError(
                "taskset_image_digest_mismatch",
                "A taskset image does not match its claimed digest.",
                category="invalid_input",
            )
        prior = seen.get(image.path)
        identity = (image.media_type, image.digest, image.data)
        if expected.get(image.path) != (image.media_type, str(image.digest)):
            raise ConnectorError(
                "taskset_image_metadata_mismatch",
                "A transferred image does not match the taskset image metadata.",
                category="invalid_input",
            )
        if prior is not None:
            raise ConnectorError(
                "taskset_image_conflict",
                "A taskset image path appears more than once.",
                category="invalid_input",
            )
        _write_immutable(directory.joinpath(*parts), image.data)
        seen[image.path] = identity
    check_context(context)
    if set(seen) != set(expected):
        raise ConnectorError(
            "taskset_images_incomplete",
            "The transfer must contain every taskset image exactly once.",
            category="invalid_input",
        )


def _taskset_image_parts(path: str) -> tuple[str, ...]:
    if (
        not isinstance(path, str)
        or not path
        or "\x00" in path
        or "\\" in path
        or path.startswith("/")
    ):
        raise ConnectorError(
            "taskset_image_path_invalid",
            "A taskset image path must stay inside the taskset.",
            category="invalid_input",
        )
    parts = tuple(path.split("/"))
    if any(part in ("", ".", "..") for part in parts):
        raise ConnectorError(
            "taskset_image_path_invalid",
            "A taskset image path must use canonical relative segments.",
            category="invalid_input",
        )
    return parts


class LocalArtifactConnector(_ScopedConnector):
    """Store private immutable bytes by digest."""

    def __init__(self, root: Path, scope: RuntimeScope):
        super().__init__(scope)
        self.root = root / "artifacts" / "sha256"
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(self.root.parent, 0o700)
        os.chmod(self.root, 0o700)
        self._lock = threading.RLock()

    def put(self, artifact: Artifact, context: OperationContext) -> Artifact:
        self._check(context)
        if _digest(artifact.data) != artifact.digest:
            raise ConnectorError(
                "artifact_digest_mismatch",
                "The artifact bytes do not match the claimed digest.",
                category="integrity",
            )
        data_path, metadata_path = self._paths(artifact.digest)
        with self._lock:
            if data_path.exists() and not metadata_path.exists():
                try:
                    data = data_path.read_bytes()
                except OSError:
                    raise ConnectorError(
                        "artifact_unreadable",
                        "The artifact cannot be read.",
                        category="integrity",
                    ) from None
                if _digest(data) != artifact.digest or data != artifact.data:
                    raise ConnectorError(
                        "artifact_damaged",
                        "The stored artifact no longer matches its immutable identity.",
                        category="integrity",
                    )
                _write_immutable(
                    metadata_path,
                    _json_bytes(
                        {
                            "digest": str(artifact.digest),
                            "mediaType": artifact.media_type,
                            "metadata": artifact.metadata,
                        }
                    ),
                )
                return artifact
            if data_path.exists() or metadata_path.exists():
                existing = self.get(artifact.digest, context)
                if existing != artifact:
                    raise ConnectorError(
                        "artifact_immutable",
                        "The artifact digest already identifies different content.",
                        category="integrity",
                    )
                return existing
            _write_immutable(data_path, artifact.data)
            try:
                _write_immutable(
                    metadata_path,
                    _json_bytes(
                        {
                            "digest": str(artifact.digest),
                            "mediaType": artifact.media_type,
                            "metadata": artifact.metadata,
                        }
                    ),
                )
            except Exception:
                data_path.unlink(missing_ok=True)
                raise
        return artifact

    def get(self, digest: ContentDigest, context: OperationContext) -> Artifact:
        self._check(context, hide=True)
        data_path, metadata_path = self._paths(digest)
        try:
            data = data_path.read_bytes()
        except FileNotFoundError:
            raise ConnectorError(
                "artifact_not_found",
                "The artifact was not found.",
                category="not_found",
            ) from None
        except OSError:
            raise ConnectorError(
                "artifact_unreadable",
                "The artifact cannot be read.",
                category="integrity",
            ) from None
        metadata = _read_object(
            metadata_path,
            code="artifact_not_found",
            message="The artifact was not found.",
        )
        if (
            _digest(data) != digest
            or metadata.get("digest") != str(digest)
            or not isinstance(metadata.get("mediaType"), str)
            or not isinstance(metadata.get("metadata", {}), dict)
        ):
            raise ConnectorError(
                "artifact_damaged",
                "The stored artifact no longer matches its immutable identity.",
                category="integrity",
            )
        return Artifact(
            digest,
            metadata["mediaType"],
            data,
            metadata.get("metadata", {}),
        )

    def _paths(self, digest: ContentDigest) -> tuple[Path, Path]:
        directory = self.root / digest.value[:2]
        return directory / digest.value, directory / f"{digest.value}.json"


class LocalJobConnector(_ScopedConnector):
    """Persist compare-and-swap jobs and exclusive expiring leases."""

    def __init__(self, root: Path, scope: RuntimeScope):
        super().__init__(scope)
        self.jobs = root / "jobs"
        self.idempotency = self.jobs / ".idempotency"
        self.leases = self.jobs / ".leases"
        self.cancellations = self.jobs / ".cancellations"
        for directory in (self.jobs, self.idempotency, self.leases, self.cancellations):
            directory.mkdir(parents=True, exist_ok=True, mode=0o700)
            os.chmod(directory, 0o700)
        for path in self.leases.glob("*.json"):
            path.unlink()
        self._lock = threading.RLock()

    def create(
        self,
        job_id: str,
        record: Mapping[str, Any],
        context: OperationContext,
    ) -> Mapping[str, Any]:
        self._check(context)
        request = {
            "jobId": job_id,
            "record": _json_data(record),
            "scope": _scope_key(context.scope),
        }
        request_digest = _digest(_json_bytes(request))
        idempotency_path = self._idempotency_path(context.idempotency_key)
        with self._lock:
            if idempotency_path.exists():
                retry = _read_object(
                    idempotency_path,
                    code="idempotency_not_found",
                    message="The idempotent request was not found.",
                )
                if retry.get("requestDigest") != str(request_digest):
                    raise ConnectorError(
                        "idempotency_conflict",
                        "The idempotency key was reused with different input.",
                        category="conflict",
                    )
                result = retry.get("result")
                if retry.get("jobId") != job_id or not isinstance(result, dict):
                    raise ConnectorError(
                        "idempotency_damaged",
                        "The stored idempotent request is invalid.",
                        category="integrity",
                    )
                if not self._job_path(job_id).exists():
                    _write_json_atomic(self._job_path(job_id), result)
                return result
            path = self._job_path(job_id)
            if path.exists():
                raise ConnectorError(
                    "job_exists",
                    "The job already exists.",
                    category="conflict",
                )
            saved = dict(_json_data(record), version=1)
            _write_immutable(
                idempotency_path,
                _json_bytes(
                    {
                        "jobId": job_id,
                        "requestDigest": str(request_digest),
                        "result": saved,
                    }
                ),
            )
            _write_json_atomic(path, saved)
        return saved

    def get(self, job_id: str, context: OperationContext) -> Mapping[str, Any]:
        self._check(context, hide=True)
        saved = _read_object(
            self._job_path(job_id),
            code="job_not_found",
            message="The job was not found.",
        )
        version = saved.get("version")
        if version is None:
            saved["version"] = 1
        elif not isinstance(version, int) or version < 1:
            raise ConnectorError(
                "job_damaged",
                "The stored job version is invalid.",
                category="integrity",
            )
        return saved

    def list(
        self,
        states: Sequence[str],
        context: OperationContext,
    ) -> Sequence[Mapping[str, Any]]:
        check_context(context)
        if context.scope != self.scope:
            return ()
        selected = set(states)
        records = []
        for path in sorted(self.jobs.glob("*.json")):
            record = self.get(path.stem, context)
            if record.get("state") in selected:
                records.append(record)
        return tuple(records)

    def update(
        self,
        job_id: str,
        record: Mapping[str, Any],
        *,
        expected_version: int,
        lease: JobLease,
        context: OperationContext,
    ) -> Mapping[str, Any]:
        self._check(context)
        with self._lock:
            self._verify_lease(lease, context)
            current = self.get(job_id, context)
            if current.get("state") == "cancelled":
                raise ConnectorError(
                    "job_cancelled",
                    "A cancelled job cannot advance.",
                    category="conflict",
                )
            if current["version"] != expected_version:
                raise ConnectorError(
                    "job_version_conflict",
                    "The job changed before this update.",
                    category="conflict",
                )
            saved = dict(_json_data(record), version=expected_version + 1)
            _write_json_atomic(self._job_path(job_id), saved)
            return saved

    def cancel(
        self,
        job_id: str,
        *,
        expected_version: int,
        context: OperationContext,
    ) -> Mapping[str, Any]:
        self._check(context)
        with self._lock:
            current = self.get(job_id, context)
            cancellation_path = self._cancellation_path(job_id)
            if cancellation_path.exists():
                cancellation = _read_object(
                    cancellation_path,
                    code="job_cancellation_not_found",
                    message="The job cancellation was not found.",
                )
                if cancellation.get("idempotencyKey") != context.idempotency_key:
                    raise ConnectorError(
                        "job_version_conflict",
                        "The job changed before cancellation.",
                        category="conflict",
                    )
                if current.get("state") == "cancelled":
                    return current
            elif current["version"] != expected_version:
                raise ConnectorError(
                    "job_version_conflict",
                    "The job changed before cancellation.",
                    category="conflict",
                )
            else:
                _write_immutable(
                    cancellation_path,
                    _json_bytes({"idempotencyKey": context.idempotency_key}),
                )
            saved = dict(current, state="cancelled", version=expected_version + 1)
            _write_json_atomic(self._job_path(job_id), saved)
            return saved

    def acquire(
        self,
        job_id: str,
        *,
        ttl_seconds: float,
        context: OperationContext,
    ) -> JobLease:
        self._check(context)
        if not math.isfinite(ttl_seconds) or ttl_seconds <= 0:
            raise ConnectorError(
                "lease_ttl_invalid",
                "A job lease needs a positive lifetime.",
                category="invalid_input",
            )
        with self._lock:
            job = self.get(job_id, context)
            if job.get("state") == "cancelled":
                raise ConnectorError(
                    "job_cancelled",
                    "A cancelled job cannot be leased.",
                    category="conflict",
                )
            path = self._lease_path(job_id)
            now_epoch = time.time()
            if path.exists():
                current = _read_object(
                    path,
                    code="lease_not_found",
                    message="The job lease was not found.",
                )
                if current.get("expiresAtEpoch", 0) > now_epoch:
                    raise ConnectorError(
                        "job_lease_conflict",
                        "Another worker holds the job lease.",
                        category="conflict",
                    )
            token = uuid.uuid4().hex
            expires_at = time.monotonic() + ttl_seconds
            _write_json_atomic(
                path,
                {
                    "token": token,
                    "owner": {"kind": context.owner.kind, "id": context.owner.id},
                    "expiresAtEpoch": now_epoch + ttl_seconds,
                },
            )
            return JobLease(job_id, token, context.owner, expires_at)

    def renew(
        self,
        lease: JobLease,
        *,
        ttl_seconds: float,
        context: OperationContext,
    ) -> JobLease:
        self._check(context)
        if not math.isfinite(ttl_seconds) or ttl_seconds <= 0:
            raise ConnectorError(
                "lease_ttl_invalid",
                "A job lease needs a positive lifetime.",
                category="invalid_input",
            )
        with self._lock:
            self._verify_lease(lease, context)
            renewed = JobLease(
                lease.job_id,
                lease.token,
                lease.owner,
                time.monotonic() + ttl_seconds,
            )
            _write_json_atomic(
                self._lease_path(lease.job_id),
                {
                    "token": lease.token,
                    "owner": {"kind": lease.owner.kind, "id": lease.owner.id},
                    "expiresAtEpoch": time.time() + ttl_seconds,
                },
            )
            return renewed

    def release(self, lease: JobLease, context: OperationContext) -> None:
        self._check(context)
        with self._lock:
            self._verify_lease(lease, context)
            self._lease_path(lease.job_id).unlink()
            _sync_directory(self.leases)

    def _verify_lease(
        self,
        lease: JobLease,
        context: OperationContext,
    ) -> dict[str, Any]:
        try:
            saved = _read_object(
                self._lease_path(lease.job_id),
                code="job_lease_lost",
                message="The job lease is no longer owned by this worker.",
            )
        except ConnectorError as error:
            if error.category != "not_found":
                raise
            raise ConnectorError(
                "job_lease_lost",
                "The job lease is no longer owned by this worker.",
                category="conflict",
            ) from None
        owner = saved.get("owner", {})
        if (
            saved.get("token") != lease.token
            or owner != {"kind": lease.owner.kind, "id": lease.owner.id}
            or lease.owner != context.owner
            or saved.get("expiresAtEpoch", 0) <= time.time()
        ):
            raise ConnectorError(
                "job_lease_lost",
                "The job lease is no longer owned by this worker.",
                category="conflict",
            )
        return saved

    def _job_path(self, job_id: str) -> Path:
        return self.jobs / f"{_checked_identifier(job_id, 'job')}.json"

    def _idempotency_path(self, key: str) -> Path:
        name = hashlib.sha256(key.encode()).hexdigest()
        return self.idempotency / f"{name}.json"

    def _lease_path(self, job_id: str) -> Path:
        return self.leases / f"{_checked_identifier(job_id, 'job')}.json"

    def _cancellation_path(self, job_id: str) -> Path:
        return self.cancellations / f"{_checked_identifier(job_id, 'job')}.json"


class LocalCandidateConnector(_ScopedConnector):
    """Store immutable candidate files and the existing promotion history."""

    DESCRIPTOR = ".candidate.json"

    def __init__(self, root: Path, scope: RuntimeScope):
        super().__init__(scope)
        self.root = root
        self.candidates = root / "candidates"
        self.promotions = root / "promotions"
        self.promotion_owners = root / ".connectors" / "promotion-owners"
        self.promotion_idempotency = root / ".connectors" / "promotion-idempotency"
        for directory in (
            self.candidates,
            self.promotions,
            self.promotion_owners,
            self.promotion_idempotency,
        ):
            directory.mkdir(parents=True, exist_ok=True, mode=0o700)
            os.chmod(directory, 0o700)
        os.chmod(self.promotion_owners.parent, 0o700)
        self._lock = threading.RLock()
        for staging in self.candidates.glob(".candidate_*.*"):
            try:
                shutil.rmtree(staging)
            except OSError as error:
                raise ConnectorError(
                    "candidate_staging_unavailable",
                    "Staged candidate data could not be removed.",
                    category="unavailable",
                    retryable=True,
                ) from error
        for deleting in self.candidates.glob(".delete-*"):
            try:
                shutil.rmtree(deleting)
                _sync_directory(self.candidates)
            except OSError as error:
                raise ConnectorError(
                    "candidate_delete_unavailable",
                    "A partially deleted candidate could not be removed.",
                    category="unavailable",
                    retryable=True,
                ) from error
        self._recover_promotion()

    def put(self, candidate: Candidate, context: OperationContext) -> Candidate:
        self._check(context)
        candidate_id = _checked_identifier(candidate.id, "candidate")
        self._validate_candidate(candidate)
        target = self.candidates / candidate_id
        with self._lock:
            if target.exists():
                existing = self.get(candidate.id, context)
                if not self._candidates_equal(existing, candidate):
                    raise ConnectorError(
                        "candidate_immutable",
                        "The candidate ID already identifies different content.",
                        category="integrity",
                    )
                return existing
            staging = self.candidates / f".{candidate_id}.{uuid.uuid4().hex}"
            staging.mkdir(mode=0o700)
            try:
                names: list[dict[str, Any]] = []
                used = {self.DESCRIPTOR, "manifest.json"}
                for artifact in candidate.artifacts:
                    name = artifact.metadata.get("name", artifact.digest.value)
                    if (
                        not isinstance(name, str)
                        or Path(name).name != name
                        or name in used
                    ):
                        raise ConnectorError(
                            "candidate_artifact_name_invalid",
                            "Candidate artifact names must be unique file names.",
                            category="invalid_input",
                        )
                    used.add(name)
                    _write_immutable(staging / name, artifact.data)
                    names.append(
                        {
                            "name": name,
                            "digest": str(artifact.digest),
                            "mediaType": artifact.media_type,
                            "metadata": artifact.metadata,
                        }
                    )
                _write_immutable(
                    staging / "manifest.json",
                    _json_bytes(candidate.manifest),
                )
                _write_immutable(
                    staging / self.DESCRIPTOR,
                    _json_bytes(
                        {
                            "id": candidate.id,
                            "digest": str(candidate.digest),
                            "contentDigest": str(
                                _candidate_content_digest(
                                    candidate.manifest,
                                    candidate.artifacts,
                                )
                            ),
                            "manifestDigest": str(_digest(_json_bytes(candidate.manifest))),
                            "artifacts": names,
                        }
                    ),
                )
                os.replace(staging, target)
                _sync_directory(self.candidates)
            finally:
                if staging.exists():
                    try:
                        shutil.rmtree(staging)
                    except OSError as error:
                        raise ConnectorError(
                            "candidate_staging_unavailable",
                            "Staged candidate data could not be removed.",
                            category="unavailable",
                            retryable=True,
                        ) from error
        return candidate

    def get(self, candidate_id: str, context: OperationContext) -> Candidate:
        self._check(context, hide=True)
        candidate_id = _checked_identifier(candidate_id, "candidate")
        directory = self.candidates / candidate_id
        if not directory.is_dir():
            raise ConnectorError(
                "candidate_not_found",
                "The candidate was not found.",
                category="not_found",
            )
        descriptor_path = directory / self.DESCRIPTOR
        with self._lock:
            if not descriptor_path.exists():
                self._migrate_existing_candidate(directory, candidate_id)
        descriptor = _read_object(
            descriptor_path,
            code="candidate_not_found",
            message="The candidate was not found.",
        )
        manifest = _read_object(
            directory / "manifest.json",
            code="candidate_not_found",
            message="The candidate was not found.",
        )
        try:
            digest = _content_digest(descriptor["digest"])
            manifest_digest = _content_digest(descriptor["manifestDigest"])
            content_digest = (
                _content_digest(descriptor["contentDigest"])
                if "contentDigest" in descriptor
                else None
            )
        except (KeyError, ValueError):
            raise ConnectorError(
                "candidate_damaged",
                "The candidate descriptor has an invalid digest.",
                category="integrity",
            ) from None
        if _digest(_json_bytes(manifest)) != manifest_digest:
            raise ConnectorError(
                "candidate_damaged",
                "The candidate manifest no longer matches its immutable identity.",
                category="integrity",
            )
        artifact_records = descriptor.get("artifacts", [])
        if not isinstance(artifact_records, list):
            raise ConnectorError(
                "candidate_damaged",
                "The candidate descriptor has invalid artifacts.",
                category="integrity",
            )
        artifacts = []
        for item in artifact_records:
            if not isinstance(item, dict):
                raise ConnectorError(
                    "candidate_damaged",
                    "The candidate descriptor has an invalid artifact.",
                    category="integrity",
                )
            try:
                name = item["name"]
                artifact_digest = _content_digest(item["digest"])
                media_type = item["mediaType"]
                metadata = item.get("metadata", {})
                if (
                    not isinstance(name, str)
                    or not isinstance(media_type, str)
                    or not isinstance(metadata, dict)
                ):
                    raise ValueError("invalid candidate artifact descriptor")
                data = (directory / name).read_bytes()
            except (KeyError, OSError, ValueError, TypeError):
                raise ConnectorError(
                    "candidate_damaged",
                    "A candidate artifact is missing or invalid.",
                    category="integrity",
                ) from None
            if Path(name).name != name or _digest(data) != artifact_digest:
                raise ConnectorError(
                    "candidate_damaged",
                    "A candidate artifact no longer matches its immutable identity.",
                    category="integrity",
                )
            artifacts.append(
                Artifact(
                    artifact_digest,
                    media_type,
                    data,
                    metadata,
                )
            )
        try:
            candidate = Candidate(
                descriptor.get("id", ""),
                digest,
                manifest,
                tuple(artifacts),
            )
        except ValueError:
            raise ConnectorError(
                "candidate_damaged",
                "The candidate descriptor is invalid.",
                category="integrity",
            ) from None
        if candidate.id != candidate_id:
            raise ConnectorError(
                "candidate_damaged",
                "The candidate descriptor names another candidate.",
                category="integrity",
            )
        if (
            content_digest is not None
            and _candidate_content_digest(candidate.manifest, candidate.artifacts)
            != content_digest
        ):
            raise ConnectorError(
                "candidate_damaged",
                "The candidate content no longer matches its immutable identity.",
                category="integrity",
            )
        self._validate_candidate(candidate)
        return candidate

    def promote(
        self,
        candidate_id: str,
        *,
        expected_generation: int,
        operation: str,
        context: OperationContext,
    ) -> Promotion:
        self._check(context)
        if operation not in ("promote", "rollback"):
            raise ConnectorError(
                "promotion_operation_invalid",
                "A promotion operation must be promote or rollback.",
                category="invalid_input",
            )
        with self._lock:
            request_digest = _digest(
                _json_bytes(
                    {
                        "candidateId": candidate_id,
                        "expectedGeneration": expected_generation,
                        "operation": operation,
                        "owner": {
                            "kind": context.owner.kind,
                            "id": context.owner.id,
                        },
                        "scope": _scope_key(context.scope),
                    }
                )
            )
            idempotency_path = self._promotion_idempotency_path(
                context.idempotency_key
            )
            if idempotency_path.exists():
                saved = _read_object(
                    idempotency_path,
                    code="promotion_idempotency_not_found",
                    message="The promotion retry was not found.",
                )
                if saved.get("requestDigest") != str(request_digest):
                    raise ConnectorError(
                        "idempotency_conflict",
                        "The idempotency key was reused with different input.",
                        category="conflict",
                    )
                generation = saved.get("generation")
                if not isinstance(generation, int):
                    raise ConnectorError(
                        "promotion_idempotency_damaged",
                        "The promotion retry record is invalid.",
                        category="integrity",
                    )
                history_path = self.promotions / f"{generation:08d}.json"
                if not history_path.exists():
                    promotion_record = saved.get("promotion")
                    owner_kind = saved.get("ownerKind")
                    if not isinstance(promotion_record, dict) or not isinstance(
                        owner_kind, str
                    ):
                        raise ConnectorError(
                            "promotion_idempotency_damaged",
                            "The promotion retry record is invalid.",
                            category="integrity",
                        )
                    self._write_promotion_record(promotion_record, owner_kind)
                elif (
                    _read_object(
                        history_path,
                        code="promotion_not_found",
                        message="The promotion generation was not found.",
                    )
                    != saved.get("promotion")
                    or self._promotion_owner_kind(generation)
                    != saved.get("ownerKind")
                ):
                    raise ConnectorError(
                        "promotion_idempotency_damaged",
                        "The promotion retry does not match its immutable generation.",
                        category="integrity",
                    )
                self._recover_promotion()
                return self._promotion_from_json(
                    _read_object(
                        history_path,
                        code="promotion_not_found",
                        message="The promotion generation was not found.",
                    ),
                    self._promotion_owner_kind(generation),
                )
            self._recover_pending_promotions()
            current = self.current(context)
            generation = current.generation if current else 0
            if generation != expected_generation:
                raise ConnectorError(
                    "promotion_generation_conflict",
                    "The promotion generation changed.",
                    category="conflict",
                )
            self.get(candidate_id, context)
            promotion = Promotion(
                generation + 1,
                candidate_id,
                current.candidate_id if current else None,
                operation,
                context.owner,
            )
            saved = self._promotion_record(promotion)
            _write_immutable(
                idempotency_path,
                _json_bytes(
                    {
                        "generation": promotion.generation,
                        "requestDigest": str(request_digest),
                        "ownerKind": promotion.owner.kind,
                        "promotion": saved,
                    }
                ),
            )
            self._write_promotion_record(saved, promotion.owner.kind)
            return promotion

    def current(self, context: OperationContext) -> Promotion | None:
        check_context(context)
        if context.scope != self.scope:
            return None
        with self._lock:
            path = self.root / "promotion.json"
            if not path.is_file():
                return None
            saved = _read_object(
                path,
                code="promotion_not_found",
                message="The promotion was not found.",
            )
            generation = saved.get("generation")
            if not isinstance(generation, int):
                raise ConnectorError(
                    "promotion_damaged",
                    "The stored promotion generation is invalid.",
                    category="integrity",
                )
            promotion = self._promotion_from_json(
                saved,
                self._promotion_owner_kind(generation),
            )
            history = _read_object(
                self.promotions / f"{promotion.generation:08d}.json",
                code="promotion_not_found",
                message="The promotion generation was not found.",
            )
            if history != saved:
                raise ConnectorError(
                    "promotion_damaged",
                    "The current promotion does not match its immutable generation.",
                    category="integrity",
                )
            return promotion

    def delete(self, candidate_id: str, context: OperationContext) -> bool:
        """Delete one immutable candidate and its colocated evaluation report."""
        self._check(context, hide=True)
        candidate_id = _checked_identifier(candidate_id, "candidate")
        directory = self.candidates / candidate_id
        deleting = self.candidates / f".delete-{candidate_id}"
        with self._lock:
            staging = tuple(self.candidates.glob(f".{candidate_id}.*"))
            if not directory.exists() and not deleting.exists() and not staging:
                return False
            try:
                if directory.exists():
                    os.replace(directory, deleting)
                    _sync_directory(self.candidates)
                if deleting.exists():
                    shutil.rmtree(deleting)
                for staged in staging:
                    shutil.rmtree(staged)
                _sync_directory(self.candidates)
            except OSError as error:
                raise ConnectorError(
                    "candidate_delete_unavailable",
                    "The candidate could not be deleted.",
                    category="unavailable",
                    retryable=True,
                ) from error
        return True

    def list(self, context: OperationContext) -> Sequence[Candidate]:
        self._check(context)
        return tuple(
            self.get(directory.name, context)
            for directory in sorted(self.candidates.iterdir())
            if directory.is_dir() and not directory.name.startswith(".")
        )

    def list_manifests(self, context: OperationContext) -> Sequence[Mapping[str, Any]]:
        self._check(context)
        records = []
        for directory in sorted(self.candidates.iterdir()):
            if not directory.is_dir() or directory.name.startswith("."):
                continue
            records.append(
                _read_object(
                    directory / "manifest.json",
                    code="candidate_not_found",
                    message="The candidate was not found.",
                )
            )
        return tuple(records)

    def artifact_path(
        self,
        candidate_id: str,
        name: str,
        context: OperationContext,
    ) -> Path:
        candidate = self.get(candidate_id, context)
        if not any(artifact.metadata.get("name") == name for artifact in candidate.artifacts):
            raise ConnectorError(
                "candidate_artifact_not_found",
                "The candidate artifact was not found.",
                category="not_found",
            )
        return self.candidates / candidate_id / name

    def promotion_json(
        self,
        context: OperationContext,
        *,
        generation: int | None = None,
    ) -> dict[str, Any] | None:
        self._check(context, hide=True)
        if generation is None:
            promotion = self.current(context)
            if promotion is None:
                return None
            path = self.root / "promotion.json"
        else:
            path = self.promotions / f"{generation:08d}.json"
        return _read_object(
            path,
            code="promotion_not_found",
            message="The promotion was not found.",
        )

    def recover_promotion(self, context: OperationContext) -> dict[str, Any] | None:
        self._check(context)
        with self._lock:
            before = self.current(context)
            self._recover_pending_promotions()
            after = self.current(context)
            if after is None or after == before:
                return None
            return self.promotion_json(context)

    def pending_promotions_json(
        self, context: OperationContext
    ) -> tuple[dict[str, Any], ...]:
        self._check(context)
        pending = []
        for path in self.promotion_idempotency.glob("*.json"):
            saved = _read_object(
                path,
                code="promotion_idempotency_not_found",
                message="The promotion retry was not found.",
            )
            promotion = saved.get("promotion")
            generation = saved.get("generation")
            if (
                isinstance(promotion, dict)
                and isinstance(generation, int)
                and not (self.promotions / f"{generation:08d}.json").exists()
            ):
                pending.append(promotion)
        return tuple(sorted(pending, key=lambda item: item["generation"]))

    def discard_pending_promotion(
        self,
        candidate_id: str,
        context: OperationContext,
    ) -> int:
        self._check(context)
        removed = 0
        with self._lock:
            for path in self.promotion_idempotency.glob("*.json"):
                saved = _read_object(
                    path,
                    code="promotion_idempotency_not_found",
                    message="The promotion retry was not found.",
                )
                promotion = saved.get("promotion")
                generation = saved.get("generation")
                if (
                    isinstance(promotion, dict)
                    and promotion.get("candidateId") == candidate_id
                    and isinstance(generation, int)
                    and not (self.promotions / f"{generation:08d}.json").exists()
                ):
                    path.unlink()
                    removed += 1
            if removed:
                _sync_directory(self.promotion_idempotency)
        return removed

    def promotion_retry_json(
        self,
        context: OperationContext,
        *,
        expected_generation: int,
        operation: str,
    ) -> dict[str, Any] | None:
        self._check(context)
        path = self._promotion_idempotency_path(context.idempotency_key)
        if not path.exists():
            return None
        saved = _read_object(
            path,
            code="promotion_idempotency_not_found",
            message="The promotion retry was not found.",
        )
        promotion = saved.get("promotion")
        owner_kind = saved.get("ownerKind")
        if not isinstance(promotion, dict) or not isinstance(owner_kind, str):
            raise ConnectorError(
                "promotion_idempotency_damaged",
                "The promotion retry record is invalid.",
                category="integrity",
            )
        parsed = self._promotion_from_json(promotion, owner_kind)
        if (
            parsed.generation != expected_generation + 1
            or parsed.operation != operation
            or parsed.owner != context.owner
        ):
            raise ConnectorError(
                "idempotency_conflict",
                "The idempotency key was reused with different input.",
                category="conflict",
            )
        return promotion

    def _validate_candidate(self, candidate: Candidate) -> None:
        for artifact in candidate.artifacts:
            if _digest(artifact.data) != artifact.digest:
                raise ConnectorError(
                    "candidate_digest_mismatch",
                    "A candidate artifact does not match its digest.",
                    category="integrity",
                )
    @staticmethod
    def _candidates_equal(left: Candidate, right: Candidate) -> bool:
        return (
            left.id == right.id
            and left.digest == right.digest
            and left.manifest == right.manifest
            and tuple(left.artifacts) == tuple(right.artifacts)
        )

    def _promotion_record(self, promotion: Promotion) -> dict[str, Any]:
        return {
            "schemaVersion": "replica.decision-promotion/v1",
            "generation": promotion.generation,
            "candidateId": promotion.candidate_id,
            "previousCandidateId": promotion.previous_candidate_id,
            "operation": promotion.operation,
            "promotedBy": promotion.owner.id,
            "promotedAt": _timestamp(),
        }

    def _write_promotion_record(
        self, saved: Mapping[str, Any], owner_kind: str
    ) -> None:
        generation = saved.get("generation")
        if not isinstance(generation, int):
            raise ConnectorError(
                "promotion_damaged",
                "The promotion generation is invalid.",
                category="integrity",
            )
        history = self.promotions / f"{generation:08d}.json"
        data = _json_bytes(saved)
        owner_path = self.promotion_owners / f"{generation:08d}.json"
        owner_data = _json_bytes({"kind": owner_kind})
        if owner_path.exists():
            if owner_path.read_bytes() != owner_data:
                raise ConnectorError(
                    "promotion_owner_immutable",
                    "The promotion generation already identifies another owner.",
                    category="integrity",
                )
        else:
            _write_immutable(owner_path, owner_data)
        if history.exists():
            if history.read_bytes() != data:
                raise ConnectorError(
                    "promotion_generation_immutable",
                    "The promotion generation already identifies another decision.",
                    category="integrity",
                )
        else:
            _write_immutable(history, data)
        _write_json_atomic(self.root / "promotion.json", saved)

    def _recover_promotion(self) -> dict[str, Any] | None:
        history = sorted(self.promotions.glob("*.json"))
        if not history:
            return None
        latest = _read_object(
            history[-1],
            code="promotion_not_found",
            message="The promotion generation was not found.",
        )
        latest_generation = latest.get("generation")
        if not isinstance(latest_generation, int):
            raise ConnectorError(
                "promotion_damaged",
                "The latest promotion generation is invalid.",
                category="integrity",
            )
        promotion = self._promotion_from_json(
            latest,
            self._promotion_owner_kind(latest_generation),
        )
        if history[-1].name != f"{promotion.generation:08d}.json":
            raise ConnectorError(
                "promotion_damaged",
                "The latest promotion generation is invalid.",
                category="integrity",
            )
        current_path = self.root / "promotion.json"
        current = (
            _read_object(
                current_path,
                code="promotion_not_found",
                message="The promotion was not found.",
            )
            if current_path.is_file()
            else None
        )
        current_generation = current.get("generation", 0) if current else 0
        if promotion.generation == current_generation:
            return None
        if (
            promotion.generation == current_generation + 1
            and latest.get("previousCandidateId")
            == (current.get("candidateId") if current else None)
        ):
            _write_json_atomic(current_path, latest)
            return latest
        raise ConnectorError(
            "promotion_damaged",
            "Promotion history is not one generation ahead of the current pointer.",
            category="integrity",
        )

    def _recover_pending_promotions(self) -> None:
        pending: dict[int, tuple[dict[str, Any], str]] = {}
        for path in self.promotion_idempotency.glob("*.json"):
            saved = _read_object(
                path,
                code="promotion_idempotency_not_found",
                message="The promotion retry was not found.",
            )
            promotion = saved.get("promotion")
            owner_kind = saved.get("ownerKind")
            generation = saved.get("generation")
            if promotion is None and owner_kind is None:
                continue
            if (
                not isinstance(promotion, dict)
                or not isinstance(owner_kind, str)
                or not isinstance(generation, int)
                or promotion.get("generation") != generation
            ):
                raise ConnectorError(
                    "promotion_idempotency_damaged",
                    "A promotion retry record is invalid.",
                    category="integrity",
                )
            parsed = self._promotion_from_json(promotion, owner_kind)
            expected_digest = _digest(
                _json_bytes(
                    {
                        "candidateId": parsed.candidate_id,
                        "expectedGeneration": parsed.generation - 1,
                        "operation": parsed.operation,
                        "owner": {
                            "kind": parsed.owner.kind,
                            "id": parsed.owner.id,
                        },
                        "scope": _scope_key(self.scope),
                    }
                )
            )
            if saved.get("requestDigest") != str(expected_digest):
                raise ConnectorError(
                    "promotion_idempotency_damaged",
                    "A promotion retry record has invalid request identity.",
                    category="integrity",
                )
            existing = pending.get(generation)
            value = (promotion, owner_kind)
            if existing is not None and existing != value:
                raise ConnectorError(
                    "promotion_idempotency_damaged",
                    "Two promotion retries claim the same generation.",
                    category="integrity",
                )
            pending[generation] = value
        current_path = self.root / "promotion.json"
        current = (
            _read_object(
                current_path,
                code="promotion_not_found",
                message="The promotion was not found.",
            )
            if current_path.exists()
            else None
        )
        current_generation = current.get("generation", 0) if current else 0
        current_candidate = current.get("candidateId") if current else None
        for generation, (promotion, owner_kind) in sorted(pending.items()):
            history = self.promotions / f"{generation:08d}.json"
            if history.exists():
                if (
                    _read_object(
                        history,
                        code="promotion_not_found",
                        message="The promotion generation was not found.",
                    )
                    != promotion
                    or self._promotion_owner_kind(generation) != owner_kind
                ):
                    raise ConnectorError(
                        "promotion_idempotency_damaged",
                        "A promotion retry does not match its immutable generation.",
                        category="integrity",
                    )
                if generation > current_generation:
                    self._recover_promotion()
                    current_generation = generation
                    current_candidate = promotion.get("candidateId")
                continue
            if (
                generation != current_generation + 1
                or promotion.get("previousCandidateId") != current_candidate
            ):
                raise ConnectorError(
                    "promotion_idempotency_damaged",
                    "A pending promotion retry is not the next generation.",
                    category="integrity",
                )
            self._write_promotion_record(promotion, owner_kind)
            current_generation = generation
            current_candidate = promotion.get("candidateId")

    def _migrate_existing_candidate(self, directory: Path, candidate_id: str) -> None:
        manifest = _read_object(
            directory / "manifest.json",
            code="candidate_not_found",
            message="The candidate was not found.",
        )
        adapter = manifest.get("adapter", {})
        adapter_name = adapter.get("file") if isinstance(adapter, dict) else None
        names = [name for name in (adapter_name, "evaluation.json") if isinstance(name, str)]
        artifacts = []
        for name in names:
            if Path(name).name != name:
                raise ConnectorError(
                    "candidate_damaged",
                    "An existing candidate artifact has an invalid name.",
                    category="integrity",
                )
            path = directory / name
            try:
                data = path.read_bytes()
            except OSError:
                raise ConnectorError(
                    "candidate_damaged",
                    "An existing candidate artifact cannot be read.",
                    category="integrity",
                ) from None
            artifacts.append(
                {
                    "name": name,
                    "digest": str(_digest(data)),
                    "mediaType": (
                        "application/json"
                        if name.endswith(".json")
                        else "application/octet-stream"
                    ),
                    "metadata": {"name": name},
                }
            )
        if not artifacts:
            raise ConnectorError(
                "candidate_damaged",
                "The existing candidate has no artifacts.",
                category="integrity",
            )
        candidate_artifacts = tuple(
            Artifact(
                _content_digest(item["digest"]),
                item["mediaType"],
                (directory / item["name"]).read_bytes(),
                item["metadata"],
            )
            for item in artifacts
        )
        _write_immutable(
            directory / self.DESCRIPTOR,
            _json_bytes(
                {
                    "id": candidate_id,
                    "digest": str(_digest(candidate_id.encode())),
                    "contentDigest": str(
                        _candidate_content_digest(manifest, candidate_artifacts)
                    ),
                    "manifestDigest": str(_digest(_json_bytes(manifest))),
                    "artifacts": artifacts,
                }
            ),
        )

    def _promotion_owner_kind(self, generation: int) -> str:
        path = self.promotion_owners / f"{generation:08d}.json"
        if not path.exists():
            return "human"
        saved = _read_object(
            path,
            code="promotion_owner_not_found",
            message="The promotion owner was not found.",
        )
        kind = saved.get("kind")
        if kind not in ("human", "service", "worker"):
            raise ConnectorError(
                "promotion_damaged",
                "The stored promotion owner is invalid.",
                category="integrity",
            )
        return kind

    def _promotion_idempotency_path(self, key: str) -> Path:
        return self.promotion_idempotency / (
            hashlib.sha256(key.encode()).hexdigest() + ".json"
        )

    @staticmethod
    def _promotion_from_json(
        saved: Mapping[str, Any],
        owner_kind: str,
    ) -> Promotion:
        try:
            return Promotion(
                saved["generation"],
                saved["candidateId"],
                saved.get("previousCandidateId"),
                saved["operation"],
                RuntimeOwner(owner_kind, saved["promotedBy"]),
            )
        except (KeyError, TypeError, ValueError):
            raise ConnectorError(
                "promotion_damaged",
                "The stored promotion is invalid.",
                category="integrity",
            ) from None


class LocalTrainingConnector:
    """Project an existing trusted local backend onto bounded training."""

    def __init__(self, backend: Any):
        self.backend = backend
        self.name = backend.name
        self.production_eligible = backend.production_eligible
        self.requires_credential = getattr(backend, "requires_credential", True)
        self.supports_hard_credit_budget = bool(
            getattr(backend, "supports_hard_credit_budget", False)
        )

    def train(
        self,
        taskset: Taskset,
        work_directory: Path,
        *,
        max_updates: int,
        context: OperationContext,
        credential: Credential | None,
    ) -> Any:
        check_context(context)
        if context.budget_mode == "hard" and not self.supports_hard_credit_budget:
            raise ConnectorError(
                "hard_budget_unsupported",
                "The training connector cannot enforce a hard credit budget.",
                category="invalid_input",
            )
        bounded_updates = max_updates
        if context.budget_mode == "hard":
            assert context.max_credits is not None
            bounded_updates = min(max_updates, math.floor(context.max_credits))
            if bounded_updates < 1:
                raise ConnectorError(
                    "credit_budget_too_small",
                    "The hard credit budget cannot fund one training update.",
                    category="invalid_input",
                )
        train_with_context = getattr(self.backend, "train_with_context", None)
        if train_with_context is not None:
            result = train_with_context(
                taskset,
                work_directory,
                max_updates=bounded_updates,
                context=context,
                credential=credential,
            )
        else:
            result = self.backend.train(
                taskset,
                work_directory,
                max_updates=bounded_updates,
                deadline=context.deadline,
            )
        if not isinstance(result, TrainingResult):
            return result
        credits = float(result.updates_completed)
        usage = tuple(result.usage)
        if not any(
            item.kind == "training_credits" and item.unit == "credits"
            for item in usage
        ):
            usage += (
                Usage(
                    operation_id=context.operation_id,
                    scope=context.scope,
                    connector=self.name,
                    kind="training_credits",
                    quantity=credits,
                    unit="credits",
                    cost=0.0,
                    currency="USD",
                    metadata={
                        "updatesCompleted": result.updates_completed,
                        "requestedUpdates": max_updates,
                        "budgetMode": context.budget_mode,
                    },
                    source="local-training-connector",
                ),
            )
        return TrainingResult(
            adapter_name=result.adapter_name,
            adapter=result.adapter,
            baseline_report=result.baseline_report,
            candidate_report=result.candidate_report,
            metadata=result.metadata,
            updates_completed=result.updates_completed,
            usage=usage,
        )


class LocalInferenceConnector(_ScopedConnector):
    """Project an existing trusted local backend onto bounded inference."""

    persists_results = True

    def __init__(
        self,
        root: Path,
        configured_name: str,
        backend: Any,
        scope: RuntimeScope,
    ):
        super().__init__(scope)
        self.backend = backend
        self.name = configured_name
        self.legacy_name = backend.name
        self.requires_credential = getattr(backend, "requires_credential", True)
        self.max_concurrent_inference = getattr(
            backend,
            "max_concurrent_inference",
            None,
        )
        self.legacy_idempotency = root / "inference" / ".idempotency"
        backend_directory = hashlib.sha256(self.name.encode()).hexdigest()
        self.idempotency = self.legacy_idempotency / backend_directory
        self.idempotency.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(self.legacy_idempotency.parent, 0o700)
        os.chmod(self.legacy_idempotency, 0o700)
        os.chmod(self.idempotency.parent, 0o700)
        os.chmod(self.idempotency, 0o700)
        self._lock = threading.RLock()
        self._remove_staging_files(self.idempotency)

    def __getstate__(self) -> dict[str, Any]:
        state = self.__dict__.copy()
        state.pop("_lock", None)
        return state

    def __setstate__(self, state: Mapping[str, Any]) -> None:
        self.__dict__.update(state)
        self._lock = threading.RLock()

    def readiness(self) -> Mapping[str, Any] | None:
        readiness = getattr(self.backend, "readiness", None)
        return readiness() if readiness is not None else None

    def project_request(self, request: Mapping[str, Any]) -> Mapping[str, Any]:
        project = getattr(self.backend, "project_request", None)
        if project is not None:
            return project(request)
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

    def predict(
        self,
        adapter: Path,
        request: Mapping[str, Any],
        *,
        context: OperationContext,
        credential: Credential | None,
    ) -> Mapping[str, Any]:
        del credential
        self._check(context)
        request_digest = str(
            _digest(
                _json_bytes(
                    {
                        "adapterDigest": hashlib.sha256(adapter.read_bytes()).hexdigest(),
                        "request": request,
                    }
                )
            )
        )
        path = self.idempotency / hashlib.sha256(context.idempotency_key.encode()).hexdigest()
        with self._lock:
            if path.exists():
                saved = _read_object(
                    path,
                    code="inference_idempotency_not_found",
                    message="The inference retry record was not found.",
                )
                if saved.get("requestDigest") != request_digest:
                    raise ConnectorError(
                        "idempotency_conflict",
                        "The idempotency key was reused with different input.",
                        category="conflict",
                    )
                saved_candidate = saved.get("candidateId")
                if saved_candidate != adapter.parent.name:
                    raise ConnectorError(
                        "idempotency_conflict",
                        "The idempotency key was reused for another candidate.",
                        category="conflict",
                    )
                result = saved.get("result")
                if not isinstance(result, dict):
                    raise ConnectorError(
                        "inference_idempotency_damaged",
                        "The inference retry record is invalid.",
                        category="integrity",
                    )
                return result
            predict_with_context = getattr(self.backend, "predict_with_context", None)
            if predict_with_context is not None:
                result = predict_with_context(
                    adapter,
                    request,
                    context=context,
                    timeout_seconds=max(0.0, context.deadline - time.monotonic()),
                )
            else:
                result = self.backend.predict(
                    adapter,
                    request,
                    timeout_seconds=max(0.0, context.deadline - time.monotonic()),
                )
            saved_result = dict(_json_data(result))
            _write_immutable(
                path,
                _json_bytes(
                    {
                        "backend": self.name,
                        "requestDigest": request_digest,
                        "candidateId": adapter.parent.name,
                        "createdAt": _timestamp(),
                        "result": saved_result,
                    }
                ),
            )
            return saved_result

    def adopt_legacy_results(
        self,
        candidate_backends: Mapping[str, str],
        context: OperationContext,
    ) -> Sequence[tuple[str, str]]:
        """Move pre-namespace retry results to the backend that created their candidate."""
        self._check(context)
        migrated_references = []
        with self._lock:
            self._remove_staging_files(self.legacy_idempotency)
            for path in sorted(self.legacy_idempotency.iterdir()):
                if not path.is_file() or not re.fullmatch(r"[0-9a-f]{64}", path.name):
                    continue
                saved = _read_object(
                    path,
                    code="inference_idempotency_not_found",
                    message="The inference retry record was not found.",
                )
                candidate_id = saved.get("candidateId")
                configured_owner = (
                    candidate_backends.get(candidate_id)
                    if isinstance(candidate_id, str)
                    else None
                )
                recorded_owner = saved.get("backend")
                if configured_owner != self.name or recorded_owner not in (
                    None,
                    self.name,
                    self.legacy_name,
                ):
                    continue
                destination = self.idempotency / path.name
                migrated = dict(saved, backend=self.name)
                if destination.exists():
                    existing = _read_object(
                        destination,
                        code="inference_idempotency_not_found",
                        message="The inference retry record was not found.",
                    )
                    if existing != migrated:
                        raise ConnectorError(
                            "inference_idempotency_damaged",
                            "The inference retry record conflicts with its backend namespace.",
                            category="integrity",
                        )
                else:
                    _write_immutable(destination, _json_bytes(migrated))
                migrated_references.append(
                    (
                        f"inference:{self.legacy_name}:{path.name}",
                        f"inference:{self.name}:{path.name}",
                    )
                )
        return tuple(migrated_references)

    def finalize_legacy_result(
        self, reference: str, context: OperationContext
    ) -> None:
        """Remove a legacy retry result after its old inventory is tombstoned."""
        self._check(context)
        prefix = f"inference:{self.legacy_name}:"
        if not reference.startswith(prefix):
            return
        digest = reference.removeprefix(prefix)
        if not re.fullmatch(r"[0-9a-f]{64}", digest):
            return
        with self._lock:
            path = self.legacy_idempotency / digest
            try:
                path.unlink()
                _sync_directory(self.legacy_idempotency)
            except FileNotFoundError:
                return
            except OSError as error:
                raise ConnectorError(
                    "inference_provenance_cleanup_unavailable",
                    "A migrated inference retry result could not be finalized.",
                    category="unavailable",
                    retryable=True,
                ) from error

    def result_candidate(
        self, reference: str, context: OperationContext
    ) -> str | None:
        """Return the candidate lineage for one persisted retry result."""
        self._check(context, hide=True)
        prefix = f"inference:{self.name}:"
        if not reference.startswith(prefix):
            return None
        digest = reference.removeprefix(prefix)
        if not re.fullmatch(r"[0-9a-f]{64}", digest):
            return None
        path = self.idempotency / digest
        if not path.is_file():
            return None
        saved = _read_object(
            path,
            code="inference_idempotency_not_found",
            message="The inference retry record was not found.",
        )
        candidate_id = saved.get("candidateId")
        return candidate_id if isinstance(candidate_id, str) else None

    def purge_unowned_legacy_results(
        self,
        candidate_backends: Mapping[str, str],
        configured_backends: Sequence[str],
        context: OperationContext,
    ) -> None:
        """Remove legacy results whose candidate cannot identify a configured owner."""
        self._check(context)
        configured = set(configured_backends)
        with self._lock:
            for path in sorted(self.legacy_idempotency.iterdir()):
                if not path.is_file() or not re.fullmatch(r"[0-9a-f]{64}", path.name):
                    continue
                saved = _read_object(
                    path,
                    code="inference_idempotency_not_found",
                    message="The inference retry record was not found.",
                )
                candidate_id = saved.get("candidateId")
                owner = saved.get("backend")
                if owner is None and isinstance(candidate_id, str):
                    owner = candidate_backends.get(candidate_id)
                if owner in configured:
                    continue
                try:
                    path.unlink()
                    _sync_directory(self.legacy_idempotency)
                except OSError as error:
                    raise ConnectorError(
                        "inference_provenance_cleanup_unavailable",
                        "A legacy inference retry result could not be removed.",
                        category="unavailable",
                        retryable=True,
                    ) from error

    def reference(self, idempotency_key: str) -> str:
        return f"inference:{self.name}:{hashlib.sha256(idempotency_key.encode()).hexdigest()}"

    def delete(self, reference: str, context: OperationContext) -> bool:
        self._check(context, hide=True)
        prefix = f"inference:{self.name}:"
        if not reference.startswith(prefix):
            raise ConnectorError(
                "inference_result_not_found",
                "The inference result was not found.",
                category="not_found",
            )
        digest = reference.removeprefix(prefix)
        if not re.fullmatch(r"[0-9a-f]{64}", digest):
            raise ConnectorError(
                "inference_result_not_found",
                "The inference result was not found.",
                category="not_found",
            )
        path = self.idempotency / digest
        removed = False
        try:
            path.unlink()
            removed = True
        except FileNotFoundError:
            pass
        except OSError as error:
            raise ConnectorError(
                "inference_result_delete_unavailable",
                "The inference retry result could not be deleted.",
                category="unavailable",
                retryable=True,
            ) from error
        for staging in self.idempotency.glob(f".{digest}.*"):
            try:
                staging.unlink()
                removed = True
            except OSError as error:
                raise ConnectorError(
                    "inference_result_delete_unavailable",
                    "The inference retry result could not be deleted.",
                    category="unavailable",
                    retryable=True,
                ) from error
        if removed:
            _sync_directory(self.idempotency)
        return removed

    def list_results(
        self, context: OperationContext
    ) -> Sequence[Mapping[str, Any]]:
        self._check(context)
        records = []
        for path in sorted(self.idempotency.iterdir(), key=lambda item: item.name):
            if not path.is_file() or not re.fullmatch(r"[0-9a-f]{64}", path.name):
                continue
            saved = _read_object(
                path,
                code="inference_idempotency_not_found",
                message="The inference retry record was not found.",
            )
            candidate_id = saved.get("candidateId")
            created_at = saved.get("createdAt")
            if (
                saved.get("backend") != self.name
                or not isinstance(candidate_id, str)
                or not isinstance(created_at, str)
            ):
                try:
                    path.unlink()
                    _sync_directory(self.idempotency)
                except OSError as error:
                    raise ConnectorError(
                        "inference_provenance_cleanup_unavailable",
                        "A legacy inference retry result could not be removed.",
                        category="unavailable",
                        retryable=True,
                    ) from error
                continue
            records.append(
                {
                    "reference": f"inference:{self.name}:{path.name}",
                    "candidateId": candidate_id,
                    "createdAt": created_at,
                }
            )
        return tuple(records)

    @staticmethod
    def _remove_staging_files(directory: Path) -> None:
        for path in directory.iterdir():
            if not path.is_file() or not re.fullmatch(r"\.[0-9a-f]{64}\.[0-9a-f]+", path.name):
                continue
            try:
                path.unlink()
                _sync_directory(directory)
            except OSError as error:
                raise ConnectorError(
                    "inference_staging_cleanup_unavailable",
                    "An abandoned inference retry result could not be removed.",
                    category="unavailable",
                    retryable=True,
                ) from error

    def has_result(self, reference: str, context: OperationContext) -> bool:
        self._check(context, hide=True)
        prefix = f"inference:{self.name}:"
        if not reference.startswith(prefix):
            return False
        digest = reference.removeprefix(prefix)
        return bool(re.fullmatch(r"[0-9a-f]{64}", digest)) and (
            self.idempotency / digest
        ).is_file()


class LocalCredentialConnector(_ScopedConnector):
    """Mint operation-bound local credentials from a private installation key."""

    def __init__(self, root: Path, scope: RuntimeScope):
        super().__init__(scope)
        self.root = root / "credentials"
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(self.root, 0o700)
        self.key_path = self.root / "local.key"
        if not self.key_path.exists():
            _write_immutable(self.key_path, os.urandom(32))
        self._key = self.key_path.read_bytes()
        if len(self._key) != 32:
            raise ConnectorError(
                "credential_key_damaged",
                "The local credential key is invalid.",
                category="integrity",
            )

    def acquire(
        self,
        audience: str,
        context: OperationContext,
    ) -> Credential:
        self._check(context)
        if not audience.strip():
            raise ConnectorError(
                "credential_audience_invalid",
                "A credential audience is required.",
                category="invalid_input",
            )
        expires_at = min(context.deadline, time.monotonic() + 60)
        message = "\0".join(
            (
                context.scope.tenant_id,
                context.scope.repository,
                context.operation_id,
                audience,
                f"{expires_at:.9f}",
            )
        ).encode()
        return Credential(
            hmac.new(self._key, message, hashlib.sha256).hexdigest(),
            expires_at,
            audience,
            context.scope,
            context.operation_id,
        )


class LocalPrivacyConnector(_ScopedConnector):
    """Keep content-free copy inventory, revocations, and deletion receipts."""

    def __init__(self, root: Path, scope: RuntimeScope):
        super().__init__(scope)
        self.root = root / "privacy"
        self.copies = self.root / "copies"
        self.deletions = self.root / "deletions"
        self.idempotency = self.root / ".idempotency"
        for directory in (self.root, self.copies, self.deletions, self.idempotency):
            directory.mkdir(parents=True, exist_ok=True, mode=0o700)
            os.chmod(directory, 0o700)
        self._lock = threading.RLock()

    def put_copy(
        self, record: Mapping[str, Any], context: OperationContext
    ) -> Mapping[str, Any]:
        self._check(context)
        saved = self._validated_copy(record)
        path = self._copy_path(saved["id"])
        with self._lock:
            if path.exists():
                existing = self._validated_copy(
                    _read_object(
                        path,
                        code="runtime_copy_not_found",
                        message="The runtime copy was not found.",
                    )
                )
                if existing != saved:
                    raise ConnectorError(
                        "runtime_copy_immutable",
                        "The runtime copy ID already identifies different metadata.",
                        category="conflict",
                    )
                return existing
            try:
                _write_immutable(path, _json_bytes(saved))
            except OSError as error:
                raise ConnectorError(
                    "privacy_inventory_unavailable",
                    "Runtime copy inventory could not be stored.",
                    category="unavailable",
                    retryable=True,
                ) from error
        return saved

    def get_copy(
        self, copy_id: str, context: OperationContext
    ) -> Mapping[str, Any]:
        self._check(context, hide=True)
        return self._validated_copy(
            _read_object(
                self._copy_path(copy_id),
                code="runtime_copy_not_found",
                message="The runtime copy was not found.",
            )
        )

    def list_copies(
        self,
        selectors: Mapping[str, str],
        *,
        cursor: str | None,
        limit: int,
        context: OperationContext,
    ) -> tuple[Sequence[Mapping[str, Any]], str | None]:
        self._check(context)
        if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 100:
            raise ConnectorError(
                "pagination_invalid",
                "Copy pagination limit must be from 1 to 100.",
                category="invalid_input",
            )
        if cursor is not None:
            _checked_identifier(cursor, "runtime copy cursor")
        allowed = {
            "exportId",
            "grantId",
            "evidenceDigest",
            "tasksetDigest",
        }
        if not selectors or set(selectors) - allowed or any(
            not isinstance(value, str) or not value for value in selectors.values()
        ):
            raise ConnectorError(
                "disclosure_selector_invalid",
                "Disclosure needs one or more supported exact selectors.",
                category="invalid_input",
            )
        selected = []
        for path in sorted(self.copies.glob("*.json"), key=lambda item: item.stem):
            if cursor is not None and path.stem <= cursor:
                continue
            record = self._validated_copy(
                _read_object(
                    path,
                    code="runtime_copy_not_found",
                    message="The runtime copy was not found.",
                )
            )
            if _copy_matches(record, selectors):
                selected.append(record)
            if len(selected) > limit:
                break
        next_cursor = selected[limit - 1]["id"] if len(selected) > limit else None
        return tuple(selected[:limit]), next_cursor

    def list_all_copies(
        self, context: OperationContext
    ) -> Sequence[Mapping[str, Any]]:
        """Return the complete local inventory for bounded startup reconciliation."""
        self._check(context)
        return tuple(
            self._validated_copy(
                _read_object(
                    path,
                    code="runtime_copy_not_found",
                    message="The runtime copy was not found.",
                )
            )
            for path in sorted(self.copies.glob("*.json"), key=lambda item: item.stem)
        )

    def tombstone_copy(
        self,
        copy_id: str,
        *,
        state: str,
        retention: Mapping[str, Any] | None,
        context: OperationContext,
    ) -> Mapping[str, Any]:
        self._check(context)
        if state not in ("registering", "active", "revoked", "deleted", "retained"):
            raise ConnectorError(
                "runtime_copy_state_invalid",
                "A runtime copy state must be registering, active, revoked, deleted, or retained.",
                category="invalid_input",
            )
        path = self._copy_path(copy_id)
        with self._lock:
            current = self._validated_copy(
                _read_object(
                    path,
                    code="runtime_copy_not_found",
                    message="The runtime copy was not found.",
                )
            )
            allowed = {
                "registering": {
                    "registering",
                    "active",
                    "revoked",
                    "deleted",
                    "retained",
                },
                "active": {"active", "revoked", "deleted", "retained"},
                "revoked": {"revoked", "deleted", "retained"},
                "deleted": {"deleted", "registering", "retained"},
                "retained": {"retained", "deleted"},
            }
            if state not in allowed[current["useState"]]:
                raise ConnectorError(
                    "runtime_copy_transition_invalid",
                    (
                        f"Runtime copy state cannot move from "
                        f"{current['useState']} to {state}."
                    ),
                    category="conflict",
                )
            if current["useState"] == state and (
                retention is None or current.get("retention") == _json_data(retention)
            ):
                return current
            saved = dict(current)
            saved["useState"] = state
            saved["state"] = state
            saved["updatedAt"] = _timestamp()
            if retention is not None:
                saved["retention"] = _json_data(retention)
            try:
                _write_json_atomic(path, saved)
            except OSError as error:
                raise ConnectorError(
                    "privacy_inventory_unavailable",
                    "Runtime copy inventory could not be updated.",
                    category="unavailable",
                    retryable=True,
                ) from error
            return self._validated_copy(saved)

    def create_deletion(
        self, request: Mapping[str, Any], context: OperationContext
    ) -> Mapping[str, Any]:
        self._check(context)
        request_data = _json_data(request)
        request_digest = str(_digest(_json_bytes(request_data)))
        key_digest = hashlib.sha256(context.idempotency_key.encode()).hexdigest()
        retry_path = self.idempotency / f"{key_digest}.json"
        with self._lock:
            retry = None
            if retry_path.exists():
                retry = _read_object(
                    retry_path,
                    code="deletion_retry_not_found",
                    message="The deletion retry record was not found.",
                )
                if retry.get("requestDigest") != request_digest:
                    raise ConnectorError(
                        "idempotency_conflict",
                        "The idempotency key was reused with different input.",
                        category="conflict",
                    )
                try:
                    return self.get_deletion(
                        retry.get("deletionId", ""), context
                    )
                except ConnectorError as error:
                    if error.category != "not_found":
                        raise
            for path in sorted(self.deletions.glob("*.json")):
                existing = self.get_deletion(path.stem, context)
                if existing.get("idempotencyKeyDigest") == key_digest:
                    if existing.get("requestDigest") != request_digest:
                        raise ConnectorError(
                            "idempotency_conflict",
                            "The idempotency key was reused with different input.",
                            category="conflict",
                        )
                    if not retry_path.exists():
                        _write_immutable(
                            retry_path,
                            _json_bytes(
                                {
                                    "deletionId": existing["id"],
                                    "requestDigest": request_digest,
                                }
                            ),
                        )
                    return existing
                if (
                    existing.get("selectors") == request_data.get("selectors")
                    and existing.get("requestedBy") == request_data.get("requestedBy")
                    and existing.get("reason") == request_data.get("reason")
                    and existing.get("retention") == request_data.get("retention")
                ):
                    try:
                        _write_immutable(
                            retry_path,
                            _json_bytes(
                                {
                                    "deletionId": existing["id"],
                                    "requestDigest": request_digest,
                                }
                            ),
                        )
                    except OSError as error:
                        raise ConnectorError(
                            "deletion_receipt_unavailable",
                            "The deletion request could not be stored durably.",
                            category="unavailable",
                            retryable=True,
                        ) from error
                    return existing
            deletion_id = (
                retry.get("deletionId")
                if isinstance(retry, dict)
                and isinstance(retry.get("deletionId"), str)
                else "deletion_"
                + hashlib.sha256(
                    (
                        _scope_key(context.scope)
                        + "\0"
                        + context.idempotency_key
                        + "\0"
                        + request_digest
                    ).encode()
                ).hexdigest()[:32]
            )
            receipt = {
                "schemaVersion": "replica.runtime-deletion-receipt/v1",
                "id": deletion_id,
                "scope": {
                    "tenantId": context.scope.tenant_id,
                    "repository": context.scope.repository,
                },
                "selectors": request_data["selectors"],
                "requestedBy": request_data["requestedBy"],
                "reason": request_data["reason"],
                "idempotencyKeyDigest": key_digest,
                "requestDigest": request_digest,
                "state": "revoking",
                "createdAt": _timestamp(),
                "updatedAt": _timestamp(),
                "items": [],
                "pendingItems": [],
                "failures": [],
                "version": 1,
            }
            if request_data.get("retention") is not None:
                receipt["retention"] = request_data["retention"]
            try:
                if not retry_path.exists():
                    _write_immutable(
                        retry_path,
                        _json_bytes(
                            {
                                "deletionId": deletion_id,
                                "requestDigest": request_digest,
                            }
                        ),
                    )
                _write_immutable(
                    self._deletion_path(deletion_id), _json_bytes(receipt)
                )
            except OSError as error:
                raise ConnectorError(
                    "deletion_receipt_unavailable",
                    "The deletion request could not be stored durably.",
                    category="unavailable",
                    retryable=True,
                ) from error
            return receipt

    def get_deletion(
        self, deletion_id: str, context: OperationContext
    ) -> Mapping[str, Any]:
        self._check(context, hide=True)
        saved = _read_object(
            self._deletion_path(deletion_id),
            code="deletion_not_found",
            message="The deletion receipt was not found.",
        )
        if (
            saved.get("schemaVersion") != "replica.runtime-deletion-receipt/v1"
            or saved.get("id") != deletion_id
            or not isinstance(saved.get("version"), int)
        ):
            raise ConnectorError(
                "deletion_receipt_damaged",
                "The deletion receipt is invalid.",
                category="integrity",
            )
        return saved

    def list_deletions(
        self, states: Sequence[str], context: OperationContext
    ) -> Sequence[Mapping[str, Any]]:
        check_context(context)
        if context.scope != self.scope:
            return ()
        selected = set(states)
        return tuple(
            receipt
            for path in sorted(self.deletions.glob("*.json"))
            if (receipt := self.get_deletion(path.stem, context)).get("state")
            in selected
        )

    def update_deletion(
        self,
        deletion_id: str,
        record: Mapping[str, Any],
        *,
        expected_version: int,
        context: OperationContext,
    ) -> Mapping[str, Any]:
        self._check(context)
        with self._lock:
            current = dict(self.get_deletion(deletion_id, context))
            if current["version"] != expected_version:
                raise ConnectorError(
                    "deletion_version_conflict",
                    "The deletion receipt changed before this update.",
                    category="conflict",
                )
            saved = dict(_json_data(record), version=expected_version + 1)
            if (
                saved.get("id") != deletion_id
                or saved.get("schemaVersion")
                != "replica.runtime-deletion-receipt/v1"
            ):
                raise ConnectorError(
                    "deletion_receipt_invalid",
                    "The deletion update must preserve the receipt identity.",
                    category="invalid_input",
                )
            try:
                _write_json_atomic(self._deletion_path(deletion_id), saved)
            except OSError as error:
                raise ConnectorError(
                    "deletion_receipt_unavailable",
                    "The deletion receipt could not be updated durably.",
                    category="unavailable",
                    retryable=True,
                ) from error
            return saved

    def _validated_copy(self, value: Mapping[str, Any]) -> dict[str, Any]:
        saved = dict(_json_data(value))
        if (
            saved.get("schemaVersion") != "replica.runtime-copy/v1"
            or not isinstance(saved.get("id"), str)
            or saved.get("kind") not in ("taskset", "candidate", "report", "inference")
            or saved.get("useState")
            not in ("registering", "active", "revoked", "deleted", "retained")
            or not isinstance(saved.get("sourceTrainingExportId"), str)
            or not isinstance(saved.get("tasksetDigest"), str)
            or not isinstance(saved.get("storage"), dict)
            or saved.get("scope")
            != {
                "tenantId": self.scope.tenant_id,
                "repository": self.scope.repository,
            }
            or not isinstance(saved.get("permittingGrantIds"), list)
            or not isinstance(saved.get("permittedPurposes"), list)
            or not isinstance(saved.get("reviewDigests"), list)
            or not isinstance(saved.get("evidenceDigests"), list)
            or not isinstance(saved.get("evidenceDigest"), str)
            or not isinstance(saved.get("retention"), dict)
            or not isinstance(saved.get("createdAt"), str)
        ):
            raise ConnectorError(
                "runtime_copy_invalid",
                "The runtime copy metadata is invalid.",
                category="invalid_input",
            )
        _checked_identifier(saved["id"], "runtime copy")
        return saved

    def _copy_path(self, copy_id: str) -> Path:
        return self.copies / f"{_checked_identifier(copy_id, 'runtime copy')}.json"

    def _deletion_path(self, deletion_id: str) -> Path:
        return self.deletions / f"{_checked_identifier(deletion_id, 'deletion')}.json"


def _copy_matches(record: Mapping[str, Any], selectors: Mapping[str, str]) -> bool:
    values = {
        "exportId": record.get("sourceTrainingExportId"),
        "grantId": record.get("permittingGrantIds", ()),
        "evidenceDigest": record.get("evidenceDigest"),
        "tasksetDigest": record.get("tasksetDigest"),
    }
    return all(
        selector in values[name]
        if isinstance(values[name], (list, tuple))
        else values[name] == selector
        for name, selector in selectors.items()
    )


class LocalObservabilityConnector(_ScopedConnector):
    """Append scoped usage and cost records to durable private JSON Lines."""

    def __init__(self, root: Path, scope: RuntimeScope):
        super().__init__(scope)
        self.root = root / "observability"
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(self.root, 0o700)
        self.path = self.root / "usage.jsonl"
        self._lock = threading.RLock()

    def record(self, usage: Usage, context: OperationContext) -> None:
        self._check(context)
        if usage.operation_id != context.operation_id or usage.scope != context.scope:
            raise ConnectorError(
                "usage_scope_mismatch",
                "Usage must be attributed to the current scoped operation.",
                category="invalid_input",
            )
        record = {
            "recordedAt": _timestamp(),
            "operationId": usage.operation_id,
            "scope": {
                "tenantId": usage.scope.tenant_id,
                "repository": usage.scope.repository,
            },
            "connector": usage.connector,
            "kind": usage.kind,
            "quantity": usage.quantity,
            "unit": usage.unit,
            "cost": usage.cost,
            "currency": usage.currency,
            "metadata": usage.metadata,
            "source": usage.source,
        }
        data = _json_bytes(record)
        with self._lock:
            descriptor = os.open(
                self.path,
                os.O_WRONLY | os.O_CREAT | os.O_APPEND,
                0o600,
            )
            with os.fdopen(descriptor, "ab") as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())

    def records(self) -> tuple[Usage, ...]:
        if not self.path.exists():
            return ()
        events = []
        try:
            lines = self.path.read_text(encoding="utf-8").splitlines()
        except OSError:
            raise ConnectorError(
                "usage_unreadable",
                "Local usage records cannot be read.",
                category="integrity",
            ) from None
        for line in lines:
            try:
                record = json.loads(line)
                scope = record["scope"]
                events.append(
                    Usage(
                        record["operationId"],
                        RuntimeScope(scope["tenantId"], scope["repository"]),
                        record["connector"],
                        record["kind"],
                        record["quantity"],
                        record["unit"],
                        record.get("cost"),
                        record.get("currency"),
                        record.get("metadata", {}),
                        record.get("source", "connector"),
                    )
                )
            except (KeyError, TypeError, ValueError, json.JSONDecodeError):
                raise ConnectorError(
                    "usage_damaged",
                    "A local usage record is invalid.",
                    category="integrity",
                ) from None
        return tuple(events)


@dataclass
class LocalConnectorBundle:
    """A composed local implementation plus lifecycle and inspection helpers."""

    connectors: RuntimeConnectors
    scope: RuntimeScope
    state_directory: Path
    taskset_reference: str | None
    taskset_digest: ContentDigest | None
    tasksets: LocalTasksetConnector
    candidates: LocalCandidateConnector
    privacy: LocalPrivacyConnector
    observability: LocalObservabilityConnector
    _owner: Any

    def close(self) -> None:
        if not self._owner.closed:
            fcntl.flock(self._owner.fileno(), fcntl.LOCK_UN)
            self._owner.close()


def create_local_connector_bundle(
    state_directory: str | os.PathLike[str],
    taskset_directory: str | os.PathLike[str] | None,
    backends: Mapping[str, Any],
    *,
    scope: RuntimeScope,
    credentials: CredentialConnector | None = None,
    observability: ObservabilityConnector | None = None,
) -> LocalConnectorBundle:
    """Compose every provider-neutral responsibility for one private local runtime."""
    if fcntl is None:
        raise ConnectorError(
            "runtime_unsupported",
            "The local connector bundle needs Unix file locking.",
            category="unavailable",
        )
    if not backends:
        raise ConnectorError(
            "backend_missing",
            "Configure at least one training backend.",
            category="invalid_input",
        )
    root = Path(state_directory).resolve()
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(root, 0o700)
    owner = (root / ".runtime.lock").open("a+b")
    os.chmod(root / ".runtime.lock", 0o600)
    try:
        fcntl.flock(owner.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        owner.close()
        raise ConnectorError(
            "runtime_in_use",
            f"Another runtime owns {root}.",
            category="conflict",
        ) from None
    try:
        scope_path = root / ".scope.json"
        expected_scope = {
            "tenantId": scope.tenant_id,
            "repository": scope.repository,
        }
        if scope_path.exists():
            saved_scope = _read_object(
                scope_path,
                code="scope_not_found",
                message="The local runtime scope was not found.",
            )
            if saved_scope != expected_scope:
                raise ConnectorError(
                    "runtime_scope_conflict",
                    "The state directory belongs to another tenant or repository.",
                    category="conflict",
                )
        else:
            _write_immutable(scope_path, _json_bytes(expected_scope))
        tasksets = LocalTasksetConnector(root, taskset_directory, scope)
        artifacts = LocalArtifactConnector(root, scope)
        jobs = LocalJobConnector(root, scope)
        candidates = LocalCandidateConnector(root, scope)
        privacy = LocalPrivacyConnector(root, scope)
        training = {
            name: LocalTrainingConnector(backend)
            for name, backend in backends.items()
        }
        inference = {
            name: LocalInferenceConnector(root, name, backend, scope)
            for name, backend in backends.items()
        }
        local_credentials = LocalCredentialConnector(root, scope)
        local_observability = LocalObservabilityConnector(root, scope)
        connectors = RuntimeConnectors(
            tasksets=tasksets,
            artifacts=artifacts,
            jobs=jobs,
            candidates=candidates,
            privacy=privacy,
            training=training,
            inference=inference,
            credentials=credentials or local_credentials,
            observability=observability or local_observability,
        )
        return LocalConnectorBundle(
            connectors,
            scope,
            root,
            tasksets.reference,
            tasksets.digest,
            tasksets,
            candidates,
            privacy,
            local_observability,
            owner,
        )
    except Exception:
        fcntl.flock(owner.fileno(), fcntl.LOCK_UN)
        owner.close()
        raise


def _content_digest(value: str) -> ContentDigest:
    algorithm, separator, digest = value.partition(":")
    if not separator:
        raise ValueError("missing digest algorithm")
    return ContentDigest(algorithm, digest)


def _timestamp() -> str:
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).isoformat(timespec="microseconds").replace(
        "+00:00",
        "Z",
    )
