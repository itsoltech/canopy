import { useLocalSearchParams } from "expo-router";
import { RoomScreen } from "../../../features/bot-rooms/RoomScreen";

export default function RoomRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();

  return <RoomScreen key={id} roomId={id} />;
}
