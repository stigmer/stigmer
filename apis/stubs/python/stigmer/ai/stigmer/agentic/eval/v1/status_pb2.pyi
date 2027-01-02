import datetime

from ai.stigmer.commons.apiresource import status_pb2 as _status_pb2
from buf.validate import validate_pb2 as _validate_pb2
from google.protobuf import timestamp_pb2 as _timestamp_pb2
from google.protobuf.internal import containers as _containers
from google.protobuf import descriptor as _descriptor
from google.protobuf import message as _message
from collections.abc import Iterable as _Iterable, Mapping as _Mapping
from typing import ClassVar as _ClassVar, Optional as _Optional, Union as _Union

DESCRIPTOR: _descriptor.FileDescriptor

class EvalStatus(_message.Message):
    __slots__ = ("audit", "digest", "case_count", "case_tags", "cases", "findings", "mock_servers", "case_sources")
    AUDIT_FIELD_NUMBER: _ClassVar[int]
    DIGEST_FIELD_NUMBER: _ClassVar[int]
    CASE_COUNT_FIELD_NUMBER: _ClassVar[int]
    CASE_TAGS_FIELD_NUMBER: _ClassVar[int]
    CASES_FIELD_NUMBER: _ClassVar[int]
    FINDINGS_FIELD_NUMBER: _ClassVar[int]
    MOCK_SERVERS_FIELD_NUMBER: _ClassVar[int]
    CASE_SOURCES_FIELD_NUMBER: _ClassVar[int]
    audit: _status_pb2.ApiResourceAudit
    digest: str
    case_count: int
    case_tags: _containers.RepeatedScalarFieldContainer[str]
    cases: _containers.RepeatedCompositeFieldContainer[EvalCaseSummary]
    findings: _containers.RepeatedCompositeFieldContainer[EvalFinding]
    mock_servers: _containers.RepeatedScalarFieldContainer[str]
    case_sources: _containers.RepeatedCompositeFieldContainer[EvalCaseSource]
    def __init__(self, audit: _Optional[_Union[_status_pb2.ApiResourceAudit, _Mapping]] = ..., digest: _Optional[str] = ..., case_count: _Optional[int] = ..., case_tags: _Optional[_Iterable[str]] = ..., cases: _Optional[_Iterable[_Union[EvalCaseSummary, _Mapping]]] = ..., findings: _Optional[_Iterable[_Union[EvalFinding, _Mapping]]] = ..., mock_servers: _Optional[_Iterable[str]] = ..., case_sources: _Optional[_Iterable[_Union[EvalCaseSource, _Mapping]]] = ...) -> None: ...

class EvalCaseSource(_message.Message):
    __slots__ = ("case_name", "run_id", "session_id", "added_at")
    CASE_NAME_FIELD_NUMBER: _ClassVar[int]
    RUN_ID_FIELD_NUMBER: _ClassVar[int]
    SESSION_ID_FIELD_NUMBER: _ClassVar[int]
    ADDED_AT_FIELD_NUMBER: _ClassVar[int]
    case_name: str
    run_id: str
    session_id: str
    added_at: _timestamp_pb2.Timestamp
    def __init__(self, case_name: _Optional[str] = ..., run_id: _Optional[str] = ..., session_id: _Optional[str] = ..., added_at: _Optional[_Union[datetime.datetime, _timestamp_pb2.Timestamp, _Mapping]] = ...) -> None: ...

class EvalCaseSummary(_message.Message):
    __slots__ = ("case_name", "path", "case_tags", "unsupported", "checks_files", "runs_scaffold")
    CASE_NAME_FIELD_NUMBER: _ClassVar[int]
    PATH_FIELD_NUMBER: _ClassVar[int]
    CASE_TAGS_FIELD_NUMBER: _ClassVar[int]
    UNSUPPORTED_FIELD_NUMBER: _ClassVar[int]
    CHECKS_FILES_FIELD_NUMBER: _ClassVar[int]
    RUNS_SCAFFOLD_FIELD_NUMBER: _ClassVar[int]
    case_name: str
    path: str
    case_tags: _containers.RepeatedScalarFieldContainer[str]
    unsupported: str
    checks_files: bool
    runs_scaffold: bool
    def __init__(self, case_name: _Optional[str] = ..., path: _Optional[str] = ..., case_tags: _Optional[_Iterable[str]] = ..., unsupported: _Optional[str] = ..., checks_files: bool = ..., runs_scaffold: bool = ...) -> None: ...

class EvalFinding(_message.Message):
    __slots__ = ("kind", "message", "path")
    KIND_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_FIELD_NUMBER: _ClassVar[int]
    PATH_FIELD_NUMBER: _ClassVar[int]
    kind: str
    message: str
    path: str
    def __init__(self, kind: _Optional[str] = ..., message: _Optional[str] = ..., path: _Optional[str] = ...) -> None: ...
