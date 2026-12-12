import { useCallback, useEffect, useRef, useState } from "react";
import { checkedFiles, matchesFile, reviewFilter, sinceReviewFilter } from "@canopy/domain/github-read";
import type { github } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { usePages } from "./usePages";

interface CodeView {
  commitSha: string;
  selected?: github.PullRequestFile;
  patch?: github.PullRequestDiff;
}

function useCodePages(snapshot: github.PullRequestSnapshot, active: boolean, commitSha: string) {
  const { client } = useSession();
  const id = snapshot.summary?.ref?.id ?? "";
  const headSha = snapshot.summary?.headSha ?? "";
  const baseSha = snapshot.baseSha;
  const comparing = commitSha === sinceReviewFilter;

  const pages = usePages(
    useCallback(
      async (cursor: string, refresh: boolean, signal?: AbortSignal) => {
        const result = await client!.api.listPullRequestFiles(
          { pullRequestId: id, cursor, refresh, headSha, baseSha, ...reviewFilter(commitSha) },
          { ...(signal && { signal }) },
        );

        return checkedFiles(result, commitSha, headSha, baseSha);
      },
      [client, id, headSha, baseSha, commitSha],
    ),
    id,
    comparing ? `${id}:files` : "",
    true,
    comparing ? "" : `files:${snapshot.accountId}:${snapshot.accessRevision}:${headSha}:${baseSha}:${commitSha}`,
    active,
    true,
  );

  const commits = usePages(
    useCallback(
      (cursor: string, refresh: boolean, signal?: AbortSignal) =>
        client!.api.listPullRequestCommits({ pullRequestId: id, cursor, refresh }, { ...(signal && { signal }) }),
      [client, id],
    ),
    id,
    "",
    false,
    `commits:${snapshot.accountId}:${snapshot.accessRevision}:${headSha}`,
    active,
  );

  const currentPage =
    !!pages.current?.comparisonState === comparing &&
    pages.current?.page?.headSha === headSha &&
    pages.current.page.baseSha === baseSha
      ? pages.current
      : undefined;

  return { pages: { ...pages, current: currentPage }, commits };
}

/** Pin every lazy patch to the selected comparison and discard obsolete responses. */
export function useCodeRead(snapshot: github.PullRequestSnapshot, active = true) {
  const { client, queries } = useSession();
  const id = snapshot.summary?.ref?.id ?? "";
  const headSha = snapshot.summary?.headSha ?? "";
  const baseSha = snapshot.baseSha;
  const key = `CodeView:${snapshot.accountId}:${snapshot.accessRevision}:${id}:${headSha}:${baseSha}`;
  const saved = queries.snapshot<CodeView>(key).data;
  const [commitSha, setCommit] = useState(saved?.commitSha ?? "");
  const [selected, setSelected] = useState<github.PullRequestFile | undefined>(saved?.selected);
  const [patch, setPatch] = useState<github.PullRequestDiff | undefined>(saved?.patch);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef({ value: 0 });
  const comparing = commitSha === sinceReviewFilter;

  useEffect(() => {
    queries.set(key, comparing ? { commitSha } : { commitSha, selected, patch });
  }, [queries, key, commitSha, selected, patch, comparing]);

  const { pages, commits } = useCodePages(snapshot, active, commitSha);
  const currentPage = pages.current;
  const reviewedSha = comparing ? (currentPage?.reviewedSha ?? "") : "";
  const range = `${key}:${commitSha}:${reviewedSha}`;
  const comparison = useRef(range);
  const [source, setSource] = useState(currentPage);

  if (source !== currentPage) {
    setSource(currentPage);
    const file = currentPage?.files.find((f) => f.path === selected?.path);

    if (!currentPage || !file || (patch && !matchesFile(patch, file, currentPage))) {
      setSelected(undefined);
      setPatch(undefined);
      setBusy(false);
      setError("");
    } else setSelected(file);
  }

  useEffect(() => {
    const serial = generation.current;
    serial.value++;

    if (comparison.current !== range) {
      comparison.current = range;
      setSelected(undefined);
      setPatch(undefined);
      setBusy(false);
      setError("");
    }

    return () => {
      serial.value++;
    };
  }, [range]);

  async function open(file: github.PullRequestFile, force = true) {
    const version = ++generation.current.value;

    if (selected?.path !== file.path) setPatch(undefined);
    setSelected(file);
    setError("");
    const load = force || file.patchState === "available";
    setBusy(load);

    if (!load) return;

    try {
      const result = await client!.api.getPullRequestDiff({
        pullRequestId: id,
        headSha,
        baseSha,
        ...reviewFilter(commitSha),
        reviewedSha,
        path: file.path,
        resourceId: String(file.sourcePage),
      });

      if (version !== generation.current.value) return;

      if (!currentPage || !matchesFile(result, file, currentPage)) throw new Error("The comparison changed.");
      setPatch(result);
    } catch {
      if (version === generation.current.value)
        setError("Changes updated or unavailable. Refresh the files, then retry.");
    } finally {
      if (version === generation.current.value) setBusy(false);
    }
  }

  function toggle(file: github.PullRequestFile) {
    if (selected?.path !== file.path) {
      void open(file, false);

      return;
    }

    generation.current.value++;
    setSelected(undefined);
    setPatch(undefined);
    setBusy(false);
  }

  return {
    pages,
    commits,
    commitSha,
    setCommit,
    selected,
    patch: comparison.current === range ? patch : undefined,
    busy,
    error,
    open,
    toggle,
  };
}
