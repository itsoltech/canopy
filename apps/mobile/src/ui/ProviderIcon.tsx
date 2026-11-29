import Svg, { Path } from "react-native-svg";
import { Provider } from "@canopy/contracts";
import { acpAgentBrand } from "@canopy/domain/acp-agents";
import { providerIconMark } from "@canopy/ui/acp-agent-marks";
import { providerColors } from "@canopy/ui/provider-icons";
import { isProviderKey } from "@canopy/ui/providers";
import { harnessName } from "@canopy/domain/provider-instances";
import { useColors } from "./theme";

export function ProviderIcon({
  provider,
  agentId,
  size = 14,
  opacity = 1,
}: {
  provider: Provider;
  agentId?: string | undefined;
  size?: number;
  opacity?: number;
}) {
  const c = useColors();
  const key = Provider[provider];

  if (!isProviderKey(key)) return null;

  const brand = key === "ACP" ? acpAgentBrand(agentId) : undefined;
  const mark = providerIconMark(key, brand?.mark);

  return (
    <Svg
      width={size}
      height={size}
      viewBox={mark.viewBox}
      fill={key === "CLAUDE" ? providerColors.CLAUDE : providerColors[c.dark ? "dark" : "light"]}
      opacity={opacity}
      accessibilityLabel={brand?.name ?? harnessName(provider)}
    >
      {mark.paths.map((d) => (
        <Path key={d} d={d} fillRule={mark.fillRule ?? "nonzero"} />
      ))}
    </Svg>
  );
}
