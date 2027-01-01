import type { ResearchRun } from "@canopy/domain/autoresearch";
import { initialTrial } from "@canopy/ui/autoresearch";
import { researchIndex, type BranchScope } from "@canopy/ui/autoresearch-explorer";
import { memo, useMemo, useState, useRef, type ComponentRef, type RefObject } from "react";
import { View, type ScrollView } from "react-native";
import { useContentInsets } from "../../ui/ScreenFrame";
import { Segmented } from "../../ui/components";
import { Markdown } from "../../ui/markdown/Markdown";
import { Dashboard, Usage } from "./Dashboard";
import { Hypotheses } from "./Hypotheses";
import { Infrastructure } from "./Infrastructure";
import { AgentRoles } from "./WorkerPlan";
import { BranchExplorer } from "./map/BranchExplorer";
import { MetricSelector } from "./Trend";
import { useResearchAction } from "./resource";
import { TrialSheet } from "./TrialSheet";

type ViewName = "overview" | "workers" | "map" | "list" | "report";

export interface ExplorerProps {
  run: ResearchRun;
  scroll: RefObject<ComponentRef<typeof ScrollView> | null>;
}

export const Explorer = memo(function Explorer({ run, scroll }: ExplorerProps) {
  const { top } = useContentInsets();
  const tabsY = useRef(0);
  const index = useMemo(() => researchIndex(run), [run]);
  const pins = useResearchAction();
  const [view, setView] = useState<ViewName>("overview");
  const [metric, setMetric] = useState(run.config.metric);
  const [selected, setSelected] = useState<number>();
  const [visible, setVisible] = useState(false);
  const [scopes, setScopes] = useState<BranchScope[]>([]);
  const [compare, setCompare] = useState<number>();
  const current = (selected !== undefined && index.byId.get(selected)) || initialTrial(run);
  const distributed = !!(run.infrastructure || run.config.fleet);
  const tabs: { value: ViewName; label: string }[] = [{ value: "overview", label: "Overview" }];

  if (distributed) tabs.push({ value: "workers", label: "Workers" });

  if (current) tabs.push({ value: "map", label: "Branch map" }, { value: "list", label: "Hypotheses" });

  if (run.report && (distributed || current)) tabs.push({ value: "report", label: "Report" });

  function choose(id: number) {
    setSelected(id);
    setVisible(true);
  }

  function showTabs() {
    scroll.current?.scrollTo({ y: Math.max(0, tabsY.current - top - 8), animated: false });
  }

  function changeScope(next: BranchScope[]) {
    setScopes(next);
    showTabs();
  }

  function isolate(id: number) {
    setSelected(id);
    changeScope([{ root: id }]);
    setVisible(false);
    setCompare(undefined);
    setView("map");
  }

  const props = current && { run, index, current, metric, onSelect: choose };

  return (
    <>
      {tabs.length > 1 && (
        <View
          onLayout={(event) => {
            tabsY.current = event.nativeEvent.layout.y;
          }}
        >
          <Segmented wrap options={tabs} value={view} onChange={setView} />
        </View>
      )}
      {view === "overview" &&
        (props ? <Dashboard {...props} onMetric={setMetric} onBranch={isolate} /> : <Usage run={run} />)}
      {view === "overview" && !distributed && !!run.config.assignments?.length && <AgentRoles config={run.config} />}
      {view === "workers" && <Infrastructure run={run} index={index} onSelect={choose} />}
      {props && (view === "list" || view === "map") && run.config.mode === "measure" && (
        <MetricSelector {...props} onMetric={setMetric} />
      )}
      {props && view === "map" && (
        <BranchExplorer {...props} scopes={scopes} onScopes={changeScope} onFocus={setSelected} />
      )}
      {props && view === "list" && <Hypotheses {...props} action={pins} onPage={showTabs} />}
      {(view === "report" || (tabs.length === 1 && !!run.report)) && <Markdown text={run.report} />}
      {props && (
        <TrialSheet
          {...props}
          action={pins}
          visible={visible}
          onClose={() => {
            setVisible(false);
            setCompare(undefined);
          }}
          onBranch={isolate}
          compare={compare}
          onCompare={setCompare}
        />
      )}
    </>
  );
});
