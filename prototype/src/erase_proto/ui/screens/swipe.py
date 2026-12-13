"""Swipe screen: decide borderline posts one at a time."""

import streamlit as st

from erase_proto.enums.review import Mark
from erase_proto.services.analysis_service import AnalysisService
from erase_proto.services.review_service import ReviewService
from erase_proto.ui import session
from erase_proto.ui.components import category_name, md, post_card


def render() -> None:
    a = session.need_analysis()
    view = session.current_view()
    if a is None or view is None:
        return
    r = session.review()
    tau, _ = session.tau_delta()
    st.header("Swipe")
    sc = AnalysisService.scores_by_id(a, view)
    ids = [p.id for p in a.archive.posts]
    mode = st.radio("Which posts", ["Borderline", "Everything marked delete"], horizontal=True)
    if mode == "Borderline":
        queue = ReviewService.borderline(ids, sc, r, tau)
        st.caption("Posts whose categories have conflicting marks, or that sit weakly in a category marked delete.")
    else:
        d = session.decisions()
        queue = [pid for pid in ids if d.get(pid) == Mark.DELETE and pid not in r.post_marks]
    if not queue:
        st.success("Nothing to review here. Mark categories keep or delete first, or everything's decided.")
        return
    st.progress(0.0 if not ids else 1 - len(queue) / len(ids), text=f"{len(queue)} left")
    pid = queue[0]
    p = a.archive.by_id[pid]
    post_card(p, note=f"♥ {p.likes} · ⟲ {p.reposts}")
    for c, s in sc.get(pid, []):
        mark = f"· {r.category_marks[c].value}" if c in r.category_marks else ""
        st.write(f"- {md(category_name(c, view))}: similarity {s:.3f} {mark}")
    b = st.columns(3)
    if b[0].button("Keep", type="primary", key=f"k_{pid}"):
        r.post_marks[pid] = Mark.KEEP
        st.rerun()
    if b[1].button("Delete", key=f"d_{pid}"):
        r.post_marks[pid] = Mark.DELETE
        st.rerun()
    if b[2].button("Undo last", key=f"u_{pid}") and r.post_marks:
        r.post_marks.pop(next(reversed(r.post_marks)))
        st.rerun()


render()
