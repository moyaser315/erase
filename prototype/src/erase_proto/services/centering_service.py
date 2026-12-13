from collections.abc import Sequence

import numpy as np

from erase_proto.schemas.analysis import GLOBAL_MEAN, AnyFloatMatrix, Centering, CenteringSummary, FloatMatrix

ZERO_NORM = 1e-9


class CenteringService:
    """Language centering (contracts section 3b): subtract each language group's mean so posts group by topic."""

    @staticmethod
    def language_means(raw: AnyFloatMatrix, lang_classes: Sequence[str], min_group: int) -> Centering:
        """Mean vector per lang_class group (float64); groups under min_group use the global mean."""
        x = np.asarray(raw, dtype=np.float64)
        dim = x.shape[1] if x.ndim == 2 else 0
        global_mean = x.mean(axis=0) if len(x) else np.zeros(dim)
        langs = np.asarray(lang_classes)
        means = {GLOBAL_MEAN: global_mean}
        sizes: dict[str, int] = {}
        fallback: list[str] = []
        for lc in sorted(set(langs.tolist())):
            mask = langs == lc
            sizes[lc] = int(mask.sum())
            if sizes[lc] >= min_group:
                means[lc] = x[mask].mean(axis=0)
            else:
                means[lc] = global_mean
                fallback.append(lc)
        return Centering(means=means, fallback=fallback, sizes=sizes, min_group=min_group)

    @staticmethod
    def center_vectors(raw: AnyFloatMatrix, lang_classes: Sequence[str], centering: Centering) -> FloatMatrix:
        """raw - mean(lang_class), L2-normalized (float64). A result with norm < 1e-9 keeps the raw vector."""
        x = np.asarray(raw, dtype=np.float64)
        if len(x) == 0:
            return x.copy()
        shifted = x - np.stack([centering.mean_for(lc) for lc in lang_classes])
        norms = np.linalg.norm(shifted, axis=1)
        out = x.copy()
        ok = norms >= ZERO_NORM
        out[ok] = shifted[ok] / norms[ok][:, None]
        return out

    @staticmethod
    def summary(centering: Centering) -> CenteringSummary:
        """Centering as written to centering.json."""
        return CenteringSummary(
            center_min_group=centering.min_group,
            group_sizes=dict(sorted(centering.sizes.items())),
            fallback_groups=sorted(centering.fallback),
            means={k: [float(v) for v in centering.means[k]] for k in sorted(centering.means)},
        )
