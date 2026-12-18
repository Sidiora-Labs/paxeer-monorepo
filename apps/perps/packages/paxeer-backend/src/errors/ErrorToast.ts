import { errorMessageForDisplay } from "@paxeer-network/paxeer-backend/core/errors/classify";
import { toast } from "@paxeer-network/ui";
export function showErrorToast(error: unknown) {
  toast.error(errorMessageForDisplay(error));
}
