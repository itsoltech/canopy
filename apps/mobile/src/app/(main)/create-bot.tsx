import { Redirect, useLocalSearchParams } from "expo-router";
import { useSession } from "../../state/session";
import { ListSkeleton } from "../../ui/Skeleton";
import { CreateBot } from "../../features/bots/CreateBot";

export default function CreateBotRoute() {
  const { ready, session } = useSession();
  const { discovery } = useLocalSearchParams<{ discovery?: string }>();

  if (!ready) return <ListSkeleton />;

  if (!session) return <Redirect href="/pair" />;

  return <CreateBot key={JSON.stringify([session.fingerprint, session.deviceId, discovery])} />;
}
