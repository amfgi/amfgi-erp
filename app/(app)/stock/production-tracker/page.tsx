import { Card, CardContent } from '@/components/ui/shadcn/card';

/** Placeholder until the feature is built. Access is checked in `proxy.ts`. */
export default function ProductionTrackerPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold tracking-tight text-foreground">Production Tracker</h1>
      <Card>
        <CardContent className="flex min-h-64 flex-col items-center justify-center gap-1 p-6 text-center">
          <p className="text-lg font-semibold text-foreground">Coming soon</p>
          <p className="text-sm text-muted-foreground">On process. This feature is being built.</p>
        </CardContent>
      </Card>
    </div>
  );
}
