import { safeFailureDetail } from "@canopy/domain/failures";
import { Notice } from "../../ui/components";
import { UpdateDetails } from "../updates/UpdateDetails";

export function CliProblem({
  message,
  detail,
  visible,
}: {
  message: string;
  detail: string | undefined;
  visible?: boolean;
}) {
  if (!(visible ?? !!detail)) return null;

  return (
    <>
      <Notice error>{message}</Notice>
      {!!detail && <UpdateDetails text={safeFailureDetail(detail)} />}
    </>
  );
}
