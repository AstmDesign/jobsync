"use client";
import { Loader, Sparkles } from "lucide-react";
import { ResponsiveCardHeader } from "../../ResponsiveCardHeader";
import { Button } from "../../ui/button";
import { Card } from "../../ui/card";

export function StructureWithAiCard({
  localServerConnected,
  connectionError,
  isStructuring,
  onStructure,
}: {
  // null for a hosted provider, or before the check for a local one has
  // answered — only an explicit false means "the local server is down", so no
  // provider comparison is needed here.
  localServerConnected: boolean | null;
  connectionError: string;
  isStructuring: boolean;
  onStructure: () => void;
}) {
  return (
    <Card className="border-dashed">
      <ResponsiveCardHeader>
        <div>
          <p className="text-sm text-muted-foreground">
            A file is attached. Structure it into sections using AI.
          </p>
          {localServerConnected === false && connectionError && (
            <p className="text-xs text-red-600 mt-1">{connectionError}</p>
          )}
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={isStructuring || localServerConnected === false}
          onClick={onStructure}
        >
          {isStructuring ? (
            <Loader className="h-4 w-4 animate-spin mr-2" />
          ) : (
            <Sparkles className="h-4 w-4 mr-2" />
          )}
          {isStructuring ? "Structuring…" : "Structure with AI"}
        </Button>
      </ResponsiveCardHeader>
    </Card>
  );
}
