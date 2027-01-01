import type { ResearchAsset, ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
import { researchFileSize } from "@canopy/ui/autoresearch-plans";
import { router } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useSession } from "../../state/session";
import { Button, Notice } from "../../ui/components";
import { useColors, useTypography, weightedFont } from "../../ui/theme";
import { Disclosure } from "./Disclosure";
import { researchFailure, useResearchPlans } from "./resource";

export function FileVersions({ files }: { files: readonly ResearchAsset[] }) {
  const c = useColors();
  const type = useTypography();

  return (
    <View>
      {files.map(({ path, bytes, digest }) => (
        <Disclosure key={path} title={path} detail={`${researchFileSize(bytes)} · SHA-256 ${digest.slice(0, 12)}…`}>
          <View style={layout.block}>
            <Text selectable style={[type.small, { color: c.muted }]}>
              {bytes.toLocaleString()} {bytes === 1 ? "byte" : "bytes"} · SHA-256
            </Text>
            <Text selectable style={[type.mono, { color: c.text }]}>
              {digest}
            </Text>
          </View>
        </Disclosure>
      ))}
    </View>
  );
}

export function Transfer({ transferredBytes, reusedBytes }: Pick<ResearchTrial, "transferredBytes" | "reusedBytes">) {
  const c = useColors();
  const type = useTypography();
  const sent = transferredBytes ?? 0;
  const reused = reusedBytes ?? 0;

  if (!sent && !reused) return null;

  return (
    <View style={layout.block}>
      <View style={layout.bar} accessible={false}>
        {sent > 0 && <View style={{ flex: sent / (sent + reused), backgroundColor: c.sky }} />}
        {reused > 0 && <View style={{ flex: reused / (sent + reused), backgroundColor: c.success }} />}
      </View>
      <View style={layout.actions}>
        <Text style={[type.meta, layout.numeric, { color: c.sky }]}>{researchFileSize(sent)} transferred</Text>
        <Text style={[type.meta, layout.numeric, { color: c.success }]}>{researchFileSize(reused)} reused</Text>
      </View>
    </View>
  );
}

interface Props {
  run: ResearchRun;
  index: number;
  files: readonly ResearchAsset[];
  onClose?: () => void;
}

export function SavedFiles({ run, index, files, onClose }: Props) {
  const plans = useResearchPlans();
  const { online } = useSession();
  const c = useColors();
  const type = useTypography();
  const [path, setPath] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const inputs = index === -1;

  async function restore() {
    if (!online || pending.current) return;
    pending.current = true;
    setBusy(true);
    setPath("");
    setError("");

    try {
      setPath(await plans.restore(run.id, index));
    } catch (cause) {
      setError(
        researchFailure(
          cause,
          "Couldn’t confirm the restore. Check .canopy-research in the primary workspace before trying again.",
        ),
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <View style={layout.block}>
      <Text
        accessibilityRole="header"
        style={[type.body, weightedFont(type.body.fontFamily, "medium"), { color: c.text }]}
      >
        {inputs ? "Saved inputs" : "Saved outputs"}
      </Text>
      <FileVersions files={files} />
      <Notice>
        {path
          ? "Canopy restored these files in the primary workspace."
          : "Restore these versions to a new directory in the primary workspace."}
      </Notice>
      {!!path && (
        <Text selectable style={[type.mono, { color: c.text }]}>
          {path}
        </Text>
      )}
      {!!error && <Notice error>{error}</Notice>}
      <View style={layout.actions}>
        <Button
          title={inputs ? "Restore inputs" : "Restore outputs"}
          size="sm"
          reserveTouchTarget
          icon="arrow-down-tray"
          disabled={!online}
          busy={busy}
          onPress={() => void restore()}
        />
        <Button
          title="Use as inputs"
          size="sm"
          reserveTouchTarget
          disabled={!online || busy}
          hint="Clone this setup and replace its input files with these versions."
          onPress={() => {
            onClose?.();
            router.push({ pathname: "/autoresearch", params: { create: "1", clone: run.id, reuse: String(index) } });
          }}
        />
      </View>
    </View>
  );
}

const layout = StyleSheet.create({
  numeric: { fontVariant: ["tabular-nums"] },
  bar: { height: 5, flexDirection: "row", overflow: "hidden", borderRadius: 3 },
  block: { gap: 8 },
  actions: { flexDirection: "row", flexWrap: "wrap", columnGap: 12 },
});
