import { toast } from "sonner";

export function toastError(error: unknown) {
  toast.error(error instanceof Error ? error.message : "Something went wrong");
}
