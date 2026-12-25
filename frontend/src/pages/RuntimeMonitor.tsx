import { RuntimeMonitor } from "@/components/admin/RuntimeMonitor";

export default function RuntimeMonitorPage() {
  return (
    <div className="space-y-6 p-6 cyber-bg-elevated min-h-screen font-mono relative">
      <div className="absolute inset-0 cyber-grid-subtle pointer-events-none" />
      <div className="relative z-10 space-y-5">
        <RuntimeMonitor />
      </div>
    </div>
  );
}
