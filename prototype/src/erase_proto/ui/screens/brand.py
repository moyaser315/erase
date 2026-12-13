"""Brand screen: find kept posts that fit the wanted account least."""

import numpy as np
import plotly.express as px
import streamlit as st

from erase_proto.enums.review import Mark
from erase_proto.schemas.analysis import BrandScores
from erase_proto.services.analysis_service import AnalysisService
from erase_proto.ui import session
from erase_proto.ui.components import post_card


def render() -> None:
    a = session.need_analysis()
    if a is None:
        return
    r = session.review()
    st.header("Brand alignment")
    desc = st.text_area("Describe the account you want", value=r.brand, placeholder="tech, AI, building things, faith")
    if not desc.strip():
        return
    r.brand = desc.strip()
    key = (id(a), r.brand, a.embedder_name)
    if st.session_state.get("brand_key") != key:
        with st.spinner("Scoring posts"):
            st.session_state.brand = AnalysisService.brand_scores(a, session.analysis_client(), r.brand)
        st.session_state.brand_key = key
    scores: BrandScores = st.session_state.brand
    align, pct = scores.alignment, scores.percentile
    st.plotly_chart(
        px.histogram(
            x=align, nbins=40, labels={"x": "alignment (cosine)"}, title="Alignment of every post with the description"
        )
    )
    cutoff = st.slider("Suggest deleting the bottom … percent", 1, 50, 20)
    d = session.decisions()
    suggestions = [
        (a.embedded_ids[i], float(align[i]), float(pct[i]))
        for i in np.argsort(align)
        if pct[i] < cutoff and d.get(a.embedded_ids[i]) == Mark.KEEP
    ]
    st.write(f"{len(suggestions)} kept posts fall in the bottom {cutoff}%.")
    if suggestions and st.button(f"Mark all {len(suggestions)} for deletion"):
        for pid, _, _ in suggestions:
            r.post_marks[pid] = Mark.DELETE
        st.rerun()
    for pid, al, pc in suggestions[:30]:
        cols = st.columns([6, 1])
        with cols[0]:
            post_card(a.archive.by_id[pid], note=f"alignment {al:.3f}, percentile {pc:.0f}")
        if cols[1].button("Delete", key=f"bd_{pid}"):
            r.post_marks[pid] = Mark.DELETE
            st.rerun()


render()
