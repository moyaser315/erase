// The core's analysis worker (embedding, clustering, scoring). Start it through `createCoreWorker()`.
import { startAnalysisWorker } from "@erase/core/worker";
import { sourceRegistry } from "../sources/engine.ts";

startAnalysisWorker(sourceRegistry);
