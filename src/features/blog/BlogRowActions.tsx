"use client";

import { useTransition } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { clearFeatured, setFeatured } from "./actions";

type Labels = { featured: string; feature: string; unfeature: string };

export function FeaturedToggle({ slug, featured, canFeature, labels }: { slug: string; featured: boolean; canFeature: boolean; labels: Labels }) {
  const [pending, start] = useTransition();
  return (
    <span className="flex items-center gap-2">
      {featured && <Badge tone="gold">{labels.featured}</Badge>}
      <Button type="button" size="sm" variant="ghost" className="h-7 px-2.5 text-xs" disabled={pending || (!featured && !canFeature)} onClick={() => start(() => (featured ? clearFeatured(slug) : setFeatured(slug)).catch(() => undefined))}>
        {featured ? labels.unfeature : labels.feature}
      </Button>
    </span>
  );
}
