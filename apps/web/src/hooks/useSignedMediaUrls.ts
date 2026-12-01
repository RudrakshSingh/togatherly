import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { SignedMediaUrl } from "@togetherly/types";
import { api } from "../services/api";

export function useSignedMediaUrls(mediaIds: string[], enabled = true) {
  const uniqueSorted = useMemo(
    () => Array.from(new Set(mediaIds.filter(Boolean))).sort(),
    [mediaIds]
  );

  const query = useQuery({
    queryKey: ["signed-media-urls", uniqueSorted],
    queryFn: () => api.createSignedReadUrls(uniqueSorted),
    enabled: enabled && uniqueSorted.length > 0,
    staleTime: 10 * 60_000,
    gcTime: 14 * 60_000,
    retry: 1,
  });

  const urlMap = useMemo(() => {
    const map = new Map<string, SignedMediaUrl>();
    for (const item of query.data?.urls ?? []) {
      map.set(item.mediaId, item);
    }
    return map;
  }, [query.data?.urls]);

  return {
    urlMap,
    isLoading: query.isLoading,
    isError: query.isError,
    refreshUrls: () => query.refetch(),
  };
}
