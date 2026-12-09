// Reads public coder/coder releases and published security advisories from
// the GitHub REST API. No secrets are needed; an optional token only raises
// the rate limit. Responses are cached by ETag, and 304s are cheap.

import { type Advisory, isSeverity, type Release } from "./model.js";
import { extractTag, parseVersion } from "./version.js";

const API = "https://api.github.com";

interface RawRelease {
  tag_name: string;
  html_url: string;
  published_at: string | null;
  draft: boolean;
  prerelease: boolean;
  body: string | null;
}

interface RawAdvisory {
  ghsa_id: string;
  html_url: string;
  summary: string;
  severity: string | null;
  published_at: string | null;
  vulnerabilities?: { patched_versions?: string | null }[] | null;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export function toRelease(raw: RawRelease): Release | null {
  if (raw.draft || raw.prerelease || !raw.published_at) return null;
  if (!parseVersion(raw.tag_name)) return null;
  return {
    tag: raw.tag_name,
    url: raw.html_url,
    publishedAt: Date.parse(raw.published_at),
    body: raw.body ?? "",
  };
}

export class GitHubClient {
  private cache = new Map<string, { etag: string; data: unknown }>();
  private releaseByTag = new Map<string, Release>();
  // Tags looked up and not found, with when, so misses are retried hourly.
  private missingTags = new Map<string, number>();

  constructor(
    private readonly repo: string,
    private readonly token?: string,
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  private async get<T>(path: string): Promise<T | null> {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "codercord",
    };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const cached = this.cache.get(path);
    if (cached) headers["If-None-Match"] = cached.etag;

    const res = await this.fetchImpl(`${API}${path}`, { headers });
    if (res.status === 304 && cached) return cached.data as T;
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`GitHub ${path} returned ${res.status}`);
    }
    const data = (await res.json()) as T;
    const etag = res.headers.get("etag");
    if (etag) this.cache.set(path, { etag, data });
    return data;
  }

  // The most recent releases, newest first.
  async listReleases(): Promise<Release[]> {
    const raw =
      (await this.get<RawRelease[]>(
        `/repos/${this.repo}/releases?per_page=100`,
      )) ?? [];
    const releases = raw.map(toRelease).filter((r): r is Release => r !== null);
    for (const release of releases) {
      this.releaseByTag.set(release.tag, release);
      this.missingTags.delete(release.tag);
    }
    return releases;
  }

  // A single release by tag; null when it does not exist (or is a draft or
  // prerelease). Hits are remembered; misses are retried after an hour.
  async getRelease(tag: string): Promise<Release | null> {
    const known = this.releaseByTag.get(tag);
    if (known) return known;
    const missedAt = this.missingTags.get(tag);
    if (missedAt && Date.now() - missedAt < 60 * 60 * 1000) return null;
    const raw = await this.get<RawRelease>(
      `/repos/${this.repo}/releases/tags/${encodeURIComponent(tag)}`,
    );
    const release = raw ? toRelease(raw) : null;
    if (release) this.releaseByTag.set(tag, release);
    else this.missingTags.set(tag, Date.now());
    return release;
  }

  // Advisories published since `since`, newest first, with patched versions
  // resolved to release tags that exist. Versions without a GitHub release
  // are dropped. Call listReleases first so most lookups hit the cache.
  async listAdvisories(since: number): Promise<Advisory[]> {
    const raw =
      (await this.get<RawAdvisory[]>(
        `/repos/${this.repo}/security-advisories?state=published&sort=published&direction=desc&per_page=50`,
      )) ?? [];
    const out: Advisory[] = [];
    for (const item of raw) {
      const severity = item.severity?.toLowerCase();
      if (!item.published_at || !isSeverity(severity)) continue;
      const publishedAt = Date.parse(item.published_at);
      if (publishedAt < since) continue;
      const tags = [
        ...new Set(
          (item.vulnerabilities ?? [])
            .map((v) => extractTag(v.patched_versions))
            .filter((t): t is string => t !== null),
        ),
      ];
      const releases = (
        await Promise.all(tags.map((tag) => this.getRelease(tag)))
      ).filter((r): r is Release => r !== null);
      out.push({
        ghsa: item.ghsa_id.toUpperCase(),
        url: item.html_url,
        title: item.summary,
        severity,
        publishedAt,
        fixedTags: releases.map((r) => r.tag),
        fixedAt:
          releases.length > 0
            ? Math.min(...releases.map((r) => r.publishedAt))
            : undefined,
      });
    }
    return out;
  }
}
