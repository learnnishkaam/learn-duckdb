import { describe, it, expect } from 'vitest';
import {
  parseStableSemver,
  isNewerStableVersion,
  findFlatpakAsset,
  formatBytes,
} from '../src/utils/updater';

describe('stable-only updater semver rules', () => {
  it('parses clean stable versions with or without v prefix', () => {
    expect(parseStableSemver('3.0.0')).toEqual([3, 0, 0]);
    expect(parseStableSemver('v3.1.4')).toEqual([3, 1, 4]);
    expect(parseStableSemver(' V10.2.9 ')).toEqual([10, 2, 9]);
  });

  it('rejects beta, alpha, rc, and non-stable tags', () => {
    expect(parseStableSemver('3.1.0-beta.1')).toBeNull();
    expect(parseStableSemver('v3.1.0-rc.1')).toBeNull();
    expect(parseStableSemver('3.1.0-alpha')).toBeNull();
    expect(parseStableSemver('3.1.0+build.12')).toBeNull();
    expect(parseStableSemver('3.1')).toBeNull();
    expect(parseStableSemver('')).toBeNull();
  });

  it('detects strictly newer stable versions and ignores equal/older/beta', () => {
    expect(isNewerStableVersion('3.0.1', '3.0.0')).toBe(true);
    expect(isNewerStableVersion('v3.1.0', '3.0.0')).toBe(true);
    expect(isNewerStableVersion('4.0.0', '3.9.9')).toBe(true);

    expect(isNewerStableVersion('3.0.0', '3.0.0')).toBe(false);
    expect(isNewerStableVersion('2.9.9', '3.0.0')).toBe(false);
    expect(isNewerStableVersion('3.1.0-beta.1', '3.0.0')).toBe(false);
    expect(isNewerStableVersion('v4.0.0-rc.1', '3.0.0')).toBe(false);
  });

  it('finds the .flatpak bundle asset and skips .flatpak.asc signatures', () => {
    const assets = [
      {
        name: 'learn-duckdb-v3.1.0-x86_64.flatpak.asc',
        browser_download_url:
          'https://github.com/learnnishkaam/learn-duckdb/releases/download/v3.1.0/learn-duckdb-v3.1.0-x86_64.flatpak.asc',
        size: 833,
      },
      {
        name: 'learn-duckdb-v3.1.0-x86_64.flatpak',
        browser_download_url:
          'https://github.com/learnnishkaam/learn-duckdb/releases/download/v3.1.0/learn-duckdb-v3.1.0-x86_64.flatpak',
        size: 9437184,
      },
    ];

    expect(findFlatpakAsset(assets)).toEqual({
      url: 'https://github.com/learnnishkaam/learn-duckdb/releases/download/v3.1.0/learn-duckdb-v3.1.0-x86_64.flatpak',
      size: 9437184,
    });
  });

  it('rejects untrusted asset hosts', () => {
    expect(
      findFlatpakAsset([
        {
          name: 'learn-duckdb-v3.1.0-x86_64.flatpak',
          browser_download_url: 'https://evil.example.com/learn-duckdb.flatpak',
          size: 1000,
        },
      ])
    ).toBeNull();
  });

  it('formats byte sizes cleanly', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024 * 250)).toBe('250.0 KB');
    expect(formatBytes(1024 * 1024 * 9.5)).toBe('9.5 MB');
  });
});
