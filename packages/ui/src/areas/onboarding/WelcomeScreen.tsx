import { Route, Routes } from "react-router-dom";
import { ChoosePlatformScreen } from "./ChoosePlatformScreen.tsx";
import { ConfirmScreen } from "./ConfirmScreen.tsx";
import { DropScreen } from "./DropScreen.tsx";
import { GuideScreen } from "./GuideScreen.tsx";
import { ProcessingScreen } from "./ProcessingScreen.tsx";
import { WelcomeStep } from "./WelcomeStep.tsx";

/**
 * Nested routes under `/welcome/*`: the index is the welcome step, then `platform`, `guide`, `archive`
 * (the drop zone, also "Open another archive"), `confirm` ("Is this you?") and `processing`.
 */
export function WelcomeScreen() {
  return (
    <Routes>
      <Route index element={<WelcomeStep />} />
      <Route path="platform" element={<ChoosePlatformScreen />} />
      <Route path="guide" element={<GuideScreen />} />
      <Route path="archive" element={<DropScreen />} />
      <Route path="confirm" element={<ConfirmScreen />} />
      <Route path="processing" element={<ProcessingScreen />} />
    </Routes>
  );
}
