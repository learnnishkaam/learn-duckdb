import { describe, it, expect } from 'vitest';
import { render } from 'svelte/server';
import BrandIcon from '../src/components/common/BrandIcon.svelte';
import ParityBadge from '../src/components/common/ParityBadge.svelte';
import { resolveBrandId, parseParityBadge, type BrandId } from '../src/components/common/brandHelpers';

describe('BrandIcon & ParityBadge Suite (Svelte 5)', () => {
  describe('Individual Icon Component Integrity', () => {
    it('should render DuckDB icon with correct SVG elements', () => {
      const { body } = render(BrandIcon, { props: { brand: 'duckdb', className: 'w-4 h-4' } });
      expect(body).toContain('<svg');
      expect(body).toContain('aria-label="DuckDB"');
      expect(body).toContain('viewBox="0 0 24 24"');
    });

    it('should render Snowflake icon with default and custom colors', () => {
      const defaultRes = render(BrandIcon, { props: { brand: 'snowflake' } });
      expect(defaultRes.body).toContain('aria-label="Snowflake"');
      expect(defaultRes.body).toContain('fill="#29B5E8"');

      const customRes = render(BrandIcon, { props: { brand: 'snowflake', color: '#00ffff' } });
      expect(customRes.body).toContain('fill="#00ffff"');
    });

    it('should render Python icon with dual-path structure', () => {
      const { body } = render(BrandIcon, { props: { brand: 'python', className: 'w-6 h-6' } });
      expect(body).toContain('aria-label="Python"');
      expect(body).toContain('viewBox="0 0 128 128"');
      expect(body).toContain('#3776AB');
      expect(body).toContain('#FFD43B');
    });

    it('should render Postgres icon with PostgreSQL branding', () => {
      const { body } = render(BrandIcon, { props: { brand: 'postgres' } });
      expect(body).toContain('aria-label="PostgreSQL"');
      expect(body).toContain('fill="#336791"');
    });

    it('should render BigQuery icon with Google BigQuery branding', () => {
      const { body } = render(BrandIcon, { props: { brand: 'bigquery' } });
      expect(body).toContain('aria-label="Google BigQuery"');
      expect(body).toContain('fill="#4285F4"');
    });

    it('should render SQLite icon with SQLite branding', () => {
      const { body } = render(BrandIcon, { props: { brand: 'sqlite' } });
      expect(body).toContain('aria-label="SQLite"');
      expect(body).toContain('fill="#003B57"');
    });

    it('should render Presto icon with Presto branding', () => {
      const { body } = render(BrandIcon, { props: { brand: 'presto' } });
      expect(body).toContain('aria-label="Presto"');
      expect(body).toContain('fill="#DD00A1"');
    });

    it('should render BuyMeACoffee icon with official Buy Me a Coffee vector mark', () => {
      const { body } = render(BrandIcon, {
        props: { brand: 'buymeacoffee', className: 'w-4 h-4 fill-current shrink-0' },
      });
      expect(body).toContain('aria-label="Buy Me a Coffee"');
      expect(body).toContain('viewBox="0 0 24 24"');
      expect(body).toContain('fill-current');
    });
  });

  describe('resolveBrandId Resolver', () => {
    it('should resolve supported platforms case-insensitively', () => {
      const brands: [string, BrandId][] = [
        ['duckdb', 'duckdb'],
        ['DUCKDB', 'duckdb'],
        ['snowflake', 'snowflake'],
        ['SNOWFLAKE', 'snowflake'],
        ['python', 'python'],
        ['postgres', 'postgres'],
        ['postgresql', 'postgres'],
        ['bigquery', 'bigquery'],
        ['sqlite', 'sqlite'],
        ['presto', 'presto'],
      ];

      for (const [input, expected] of brands) {
        expect(resolveBrandId(input), `Expected brand for ${input}`).toBe(expected);
      }
    });

    it('should return null for unsupported or generic keywords', () => {
      expect(resolveBrandId('mysql')).toBeNull();
      expect(resolveBrandId('oracle')).toBeNull();
      expect(resolveBrandId('ansi')).toBeNull();
      expect(resolveBrandId('')).toBeNull();
      expect(resolveBrandId('unknown')).toBeNull();
    });

    it('should apply custom className to rendered brand icon', () => {
      const { body } = render(BrandIcon, {
        props: { brand: 'duckdb', className: 'w-8 h-8 custom-class' },
      });
      expect(body).toContain('class="w-8 h-8 custom-class"');
    });
  });

  describe('parseParityBadge & <ParityBadge /> Renderer', () => {
    it('should accurately pair logos with corresponding technology names in "DuckDB & Snowflake Standard"', () => {
      const parts = parseParityBadge('DuckDB & Snowflake Standard');
      const duckPart = parts.find(p => p.text === 'DuckDB');
      const sfPart = parts.find(p => p.text === 'Snowflake');

      expect(duckPart?.brand).toBe('duckdb');
      expect(sfPart?.brand).toBe('snowflake');
      expect(duckPart?.brand).not.toBe('snowflake');

      const { body } = render(ParityBadge, { props: { badge: 'DuckDB & Snowflake Standard' } });
      expect(body).toContain('aria-label="DuckDB"');
      expect(body).toContain('aria-label="Snowflake"');
      expect(body).toContain('DuckDB');
      expect(body).toContain('Snowflake');
    });

    it('should render single-brand badges like "Snowflake 1:1"', () => {
      const parts = parseParityBadge('Snowflake 1:1');
      expect(parts.length).toBeGreaterThan(1);
      expect(parts.some(p => p.brand === 'snowflake')).toBe(true);

      const { body } = render(ParityBadge, { props: { badge: 'Snowflake 1:1' } });
      expect(body).toContain('aria-label="Snowflake"');
      expect(body).toContain('1:1');
    });

    it('should render multi-system badges like "BigQuery & Snowflake 1:1" and "Postgres & DuckDB Standard"', () => {
      const bqParts = parseParityBadge('BigQuery & Snowflake 1:1');
      expect(bqParts.some(p => p.brand === 'bigquery')).toBe(true);
      expect(bqParts.some(p => p.brand === 'snowflake')).toBe(true);

      const pgParts = parseParityBadge('Postgres & DuckDB Standard');
      expect(pgParts.some(p => p.brand === 'postgres')).toBe(true);
      expect(pgParts.some(p => p.brand === 'duckdb')).toBe(true);
    });

    it('should render plain text without icons for ANSI or generic standards', () => {
      const parts = parseParityBadge('ANSI SQL Standard');
      expect(parts.length).toBe(1);
      expect(parts[0]).toEqual({ text: 'ANSI SQL Standard', brand: null });

      const { body } = render(ParityBadge, { props: { badge: 'ANSI SQL Standard' } });
      expect(body).toContain('ANSI SQL Standard');
      expect(body).not.toContain('<svg');
    });
  });
});
