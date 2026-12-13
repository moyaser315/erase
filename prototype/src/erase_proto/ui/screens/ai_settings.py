"""AI settings screen: the LLM provider, model, key and focus used for AI categories."""

import streamlit as st
from pydantic import SecretStr

from erase_proto.enums.health import HealthStatus
from erase_proto.errors import MESSAGES, AppError
from erase_proto.schemas.settings import LlmPreset
from erase_proto.services.llm_config_service import LlmConfigService
from erase_proto.ui import resources, session
from erase_proto.ui.components import md


def render() -> None:
    st.header("AI settings")
    st.caption("An AI model names your categories and labels each post. Pick where it runs.")
    settings = resources.settings()
    r = session.review()
    names = [p.name for p in settings.llm.presets]
    current = LlmConfigService.preset(r.llm_preset, settings.llm)
    name = st.selectbox("Provider", names, index=names.index(current.name), key="llm_preset")
    preset = LlmConfigService.preset(name, settings.llm)
    if name != current.name or not r.llm_preset:
        r.llm_preset, r.llm_base_url, r.llm_model = preset.name, preset.base_url, preset.model
    # One widget per preset, so switching presets shows that preset's values.
    if preset.needs_key:
        r.llm_base_url = preset.base_url
        st.text_input(
            "Base URL",
            value=preset.base_url,
            key=f"llm_base_url_{name}",
            disabled=True,
            help="Fixed, so this provider's key only ever goes to it. Use Custom for another server.",
        )
    else:
        r.llm_base_url = st.text_input("Base URL", value=r.llm_base_url, key=f"llm_base_url_{name}").strip()
    r.llm_model = st.text_input(
        "Model", value=r.llm_model, key=f"llm_model_{name}", placeholder="the provider's model name"
    ).strip()
    if r.llm_base_url:
        _key_field(preset, r.llm_base_url)
    r.llm_focus = st.text_area(
        "Focus (optional)",
        value=r.llm_focus,
        placeholder="AI, software engineering and tech careers",
        help="What the account should be about. With a focus, each post is also rated keep, borderline or "
        "off topic against it.",
    ).strip()
    if st.button("Test connection"):
        _test()
    st.divider()
    if LlmConfigService.is_local(r.llm_base_url):
        st.success("This provider runs on this machine. Post text never leaves it.")
    else:
        st.warning(
            f"This provider is a cloud service at {md(r.llm_base_url) or 'the base URL'}. Running AI categories sends "
            "the text and kind (post, reply, repost) of your posts there, nothing else: no account email, no "
            "handles beyond those in the text. You see the number of posts, characters and an estimated cost, "
            "and confirm, before each run."
        )


def _key_field(preset: LlmPreset, base_url: str) -> None:
    """The key saved for a keyed preset, or for this preset and host when the base URL is the user's."""
    settings = resources.settings()
    try:
        entry = LlmConfigService.key_entry(preset, base_url)
    except AppError as e:
        st.error(e.message)
        return
    if entry is None:
        return
    if preset.needs_key and settings.llm.api_key is not None:
        st.info("ERASE_LLM__API_KEY is set; it is used instead of a saved key.")
        return
    try:
        saved = LlmConfigService.has_key(entry, settings.secrets)
    except AppError as e:
        st.error(e.message)
        return
    where = "" if preset.needs_key else f" for {md(LlmConfigService.check_base_url(base_url))}"
    st.caption(
        f"Key{where} saved in the system keychain." if saved else f"No key saved{where}. Keys go to the keychain only."
    )
    key = st.text_input("API key", type="password", key=f"llm_key_{entry}")
    c1, c2 = st.columns(2)
    try:
        if c1.button("Save key", disabled=not key):
            LlmConfigService.save_key(entry, SecretStr(key), settings.secrets)
            resources.llm_client.clear()
            st.success("Key saved.")
        if saved and c2.button("Remove key"):
            LlmConfigService.save_key(entry, SecretStr(""), settings.secrets)
            resources.llm_client.clear()
            st.rerun()
    except AppError as e:
        st.error(e.message)


def _test() -> None:
    try:
        connection = session.llm_connection()
        with st.spinner(f"Contacting {md(connection.host)}"):
            check = LlmConfigService.check(resources.llm_client(connection))
    except AppError as e:
        st.error(e.message)
        return
    if check.status == HealthStatus.OK:
        st.success(f"Connected. {md(connection.model)} is available.")
        return
    st.error(MESSAGES[check.error] if check.error else "The provider is not available.")
    if check.models:
        st.write("Models the provider has: " + md(", ".join(check.models[:30])))


render()
