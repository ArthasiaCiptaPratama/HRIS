import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAppraisalDownload } from "../api";

export function DownloadButton({
  path,
  mime,
  label,
  className,
}: {
  path: string;
  mime: string;
  label: string;
  className?: string;
}) {
  const download = useAppraisalDownload(path, mime);
  return (
    <Button
      variant="outline"
      className={className}
      disabled={download.isPending}
      onClick={() => download.mutate()}
    >
      <Download aria-hidden /> {download.isPending ? "Mengunduh…" : label}
    </Button>
  );
}
