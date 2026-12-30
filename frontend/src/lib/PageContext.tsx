"use client";

import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import { usePathname } from "next/navigation";

export interface PageFacts {
  page?: string;
  league?: string;
  team?: string;
  player?: string;
}

interface PageContextValue {
  facts: PageFacts;
  register: (key: string, facts: PageFacts) => () => void;
}

const Ctx = createContext<PageContextValue>({
  facts: {},
  register: () => () => {},
});

export function deriveFromPathname(
  pathname: string | null | undefined,
): PageFacts {
  if (!pathname) {
    return { page: "home" };
  }
  if (pathname.startsWith("/standings")) {
    return { page: "standings dashboard" };
  }
  if (pathname.startsWith("/matches")) {
    return { page: "all matches" };
  }
  if (pathname.startsWith("/bracket")) {
    return { page: "World Cup bracket" };
  }
  if (pathname.startsWith("/news")) {
    return { page: "news" };
  }
  if (pathname.startsWith("/fpl")) {
    return { page: "Fantasy Premier League" };
  }
  if (pathname.startsWith("/worldcup")) {
    return { page: "World Cup hub" };
  }
  if (pathname.startsWith("/club/")) {
    return { page: "club profile" };
  }
  if (pathname.startsWith("/player/")) {
    return { page: "player profile" };
  }
  return { page: "home" };
}

export function PageContextProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [registry, setRegistry] = useState<Record<string, PageFacts>>({});

  const pathFacts = useMemo(() => deriveFromPathname(pathname), [pathname]);

  const facts = useMemo<PageFacts>(() => {
    const merged: PageFacts = { ...pathFacts };
    for (const value of Object.values(registry)) {
      Object.assign(merged, value);
    }
    return merged;
  }, [pathFacts, registry]);

  const register = useCallback((key: string, value: PageFacts) => {
    setRegistry((prev) => ({ ...prev, [key]: value }));
    return () => {
      setRegistry((prev) => {
        if (!(key in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[key];
        return next;
      });
    };
  }, []);

  const ctxValue = useMemo(() => ({ facts, register }), [facts, register]);

  return <Ctx.Provider value={ctxValue}>{children}</Ctx.Provider>;
}

export function usePageContext(): PageFacts {
  return useContext(Ctx).facts;
}

export function useRegisterPageContext(key: string, facts: PageFacts): void {
  const { register } = useContext(Ctx);
  const factsKey = JSON.stringify(facts);
  useEffect(
    () => register(key, JSON.parse(factsKey)),
    [register, key, factsKey],
  );
}
