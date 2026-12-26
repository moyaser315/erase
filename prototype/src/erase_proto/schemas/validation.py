"""Shared constrained types for values that reach URLs, file names, selectors or the screen."""

import ipaddress
from typing import Annotated

from pydantic import Field, StringConstraints, TypeAdapter, ValidationError

# X ids are unsigned 64-bit numbers written in ASCII digits.
XId = Annotated[str, StringConstraints(pattern=r"^[0-9]{1,20}$"), Field(description="X numeric id as ASCII digits")]

# X handles: letters, digits and underscore, at most 15.
XHandle = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_]{1,15}$"), Field(description="X handle without @")]

# A label the LLM wrote that the UI shows and the classification prompt repeats.
LabelName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=60, pattern=r"^[^\x00-\x1f\x7f\[\]()!<>`*_#|]+$"),
    Field(description="Short one-line name without control or Markdown characters"),
]
LabelDescription = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=200, pattern=r"^[^\x00-\x1f\x7f]*$"),
    Field(description="One line, at most 200 characters"),
]

_X_ID: TypeAdapter[str] = TypeAdapter(XId)
_X_HANDLE: TypeAdapter[str] = TypeAdapter(XHandle)
_LABEL_NAME: TypeAdapter[str] = TypeAdapter(LabelName)


def is_x_id(value: str) -> bool:
    """True when the value is a valid XId, for checks outside a model."""
    return _valid(_X_ID, value)


def is_x_handle(value: str) -> bool:
    """True when the value is a valid XHandle, for checks outside a model."""
    return _valid(_X_HANDLE, value)


def is_label_name(value: str) -> bool:
    """True when the value is a valid LabelName once stripped, for checks outside a model."""
    return _valid(_LABEL_NAME, value.strip())


def is_loopback_host(host: str) -> bool:
    """True for localhost and loopback addresses: hosts that stay on this machine."""
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def _valid(adapter: TypeAdapter[str], value: str) -> bool:
    try:
        adapter.validate_python(value, strict=True)
    except ValidationError:
        return False
    return True
