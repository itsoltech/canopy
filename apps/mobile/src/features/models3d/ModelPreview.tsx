import { lazy, Suspense } from "react";
import { TurboModuleRegistry } from "react-native";
import { MODEL_PREVIEW_BYTES } from "@canopy/domain/thread-files";
import type { ModelView } from "@canopy/domain/model-view";
import { useSession } from "../../state/session";
import { ModelState } from "./ModelState";
import type { ModelSource } from "./transfer";

const Frame = lazy(() => import("./ModelFrame"));
const available = TurboModuleRegistry.get("RNCWebViewModule") !== null;

export type PreviewProps = {
  source: ModelSource;
  command?: ModelView;
  change?: ModelView;
};

export function ModelPreview(props: PreviewProps) {
  const { client, active, epoch } = useSession();
  const { source } = props;
  const size = "attachment" in source ? source.attachment.sizeBytes : source.file?.size;

  if (!active) return null;

  if (!available || !client) return <ModelState error="Could not open the 3D viewer. Reopen Canopy and try again." />;

  if (size !== undefined && size > BigInt(MODEL_PREVIEW_BYTES))
    return <ModelState error="This model exceeds 100 MB. Open a smaller model." />;

  return (
    <Suspense fallback={<ModelState />}>
      <Frame key={epoch} {...props} />
    </Suspense>
  );
}
