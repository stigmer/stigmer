from buf.validate import validate_pb2 as _validate_pb2
from google.protobuf import descriptor as _descriptor
from google.protobuf import message as _message
from typing import ClassVar as _ClassVar, Optional as _Optional

DESCRIPTOR: _descriptor.FileDescriptor

class EvalSpec(_message.Message):
    __slots__ = ("tag", "agent_id")
    TAG_FIELD_NUMBER: _ClassVar[int]
    AGENT_ID_FIELD_NUMBER: _ClassVar[int]
    tag: str
    agent_id: str
    def __init__(self, tag: _Optional[str] = ..., agent_id: _Optional[str] = ...) -> None: ...
