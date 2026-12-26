import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource/ibm-plex-sans-arabic/400.css";
import "@fontsource/ibm-plex-sans-arabic/600.css";
import "@fontsource/ibm-plex-sans-arabic/700.css";
import { DEFAULT_INCLUDE, type CardTheme, type DesignId, type SizeId } from "../designs.ts";
import { buildShareData } from "../model.ts";
import { sampleLens, samplePosts } from "../sample-data.ts";
import { ShareCard } from "../ShareCard.tsx";

// Dev-only page for looking at the cards: ?design=eras&size=x&theme=light
const q = new URLSearchParams(location.search);
const ps = samplePosts();
const data = buildShareData({ posts: ps, lens: sampleLens(ps), handle: "erase_demo", offsetHours: 2 });
document.body.style.background = "#888";
createRoot(document.getElementById("root")!).render(
  <ShareCard
    design={(q.get("design") ?? "eras") as DesignId}
    size={(q.get("size") ?? "x") as SizeId}
    theme={(q.get("theme") ?? "light") as CardTheme}
    data={data}
    include={{ ...DEFAULT_INCLUDE, handle: q.get("handle") === "1" }}
  />,
);
