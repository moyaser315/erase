"""Recruiter view: the newest posts that would stay on the profile."""

import streamlit as st

from erase_proto.enums.post import PostKind
from erase_proto.enums.review import Mark
from erase_proto.ui import session
from erase_proto.ui.components import post_card


def render() -> None:
    a = session.need_analysis()
    if a is None:
        return
    st.header("Recruiter view")
    st.caption("The newest 50 posts that would stay on your profile.")
    replies = st.checkbox("Include replies", value=False)
    d = session.decisions()
    kinds = {PostKind.POST, PostKind.REPOST} | ({PostKind.REPLY} if replies else set())
    remaining = [p for p in reversed(a.archive.posts) if d.get(p.id) != Mark.DELETE and p.kind in kinds][:50]
    for p in remaining:
        post_card(p, note=f"♥ {p.likes}")


render()
