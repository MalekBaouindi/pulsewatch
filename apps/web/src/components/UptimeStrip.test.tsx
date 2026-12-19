import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Day } from '../api/types';
import { severityFromUptime } from '../lib/status';
import { UptimeStrip } from './UptimeStrip';

const mk = (date: string, uptime: number | null, checks: number): Day => ({ date, uptime, checks, severity: severityFromUptime(uptime, checks) });
const days: Day[] = [mk('2026-12-10', 100, 288), mk('2026-12-11', 97.2, 288), mk('2026-12-12', 80, 288), mk('2026-12-13', null, 0), mk('2026-12-14', 99.99, 12)];

const group = () => screen.getByRole('group');
const bars = () => Array.from(group().querySelectorAll<HTMLElement>('.strip-bar'));
const live = () => document.querySelector('[aria-live="polite"]') as HTMLElement;

describe('UptimeStrip', () => {
  it('renders one bar per day, coloured by the day severity', () => {
    render(<UptimeStrip days={days} />);
    expect(bars().map((b) => b.dataset.severity)).toEqual(['operational', 'degraded', 'outage', 'nodata', 'operational']);
    expect(bars().map((b) => b.className)).toEqual(
      expect.arrayContaining(['strip-bar sev-operational', 'strip-bar sev-degraded', 'strip-bar sev-outage', 'strip-bar sev-nodata']),
    );
  });

  it('describes itself for screen readers, counting only degraded and outage days', () => {
    render(<UptimeStrip days={days} label="API daily uptime" />);
    expect(group()).toHaveAccessibleName('API daily uptime, last 5 days. 2 days with incidents. Use arrow keys to inspect each day.');
  });

  it('uses the singular for exactly one incident day and defaults the label', () => {
    render(<UptimeStrip days={[mk('2026-12-10', 100, 10), mk('2026-12-11', 50, 10)]} />);
    expect(group()).toHaveAccessibleName(/^Daily uptime, last 2 days\. 1 day with incidents\./);
  });

  it('copes with no days at all', () => {
    render(<UptimeStrip days={[]} />);
    expect(group()).toHaveAccessibleName(/last 0 days\. 0 days with incidents/);
    expect(bars()).toHaveLength(0);
  });

  it('is keyboard focusable and shows no tooltip until used', () => {
    render(<UptimeStrip days={days} />);
    expect(group()).toHaveAttribute('tabindex', '0');
    expect(document.querySelector('.strip-tip')).toBeNull();
    expect(live()).toHaveTextContent('');
  });

  it('applies the compact class', () => {
    const { container } = render(<UptimeStrip days={days} compact />);
    expect(container.firstChild).toHaveClass('strip', 'strip-compact');
  });

  describe('keyboard', () => {
    it('starts from the latest day, announces it, and shows the tooltip', async () => {
      const user = userEvent.setup();
      render(<UptimeStrip days={days} />);
      await user.tab();
      expect(group()).toHaveFocus();
      await user.keyboard('{ArrowLeft}');
      // active was null so cur = last (4); ArrowLeft goes to 3: the no-data day
      expect(live()).toHaveTextContent('Sun, 13 Dec 2026: no data, 0 checks, No data');
      const tip = document.querySelector('.strip-tip') as HTMLElement;
      expect(tip).toHaveAttribute('aria-hidden', 'true');
      expect(tip).toHaveTextContent('Sun, 13 Dec 2026');
      expect(tip).toHaveTextContent('No data');
      expect(bars()[3]).toHaveClass('is-active');
    });

    it('announces percentage, checks and severity for a day with data', async () => {
      const user = userEvent.setup();
      render(<UptimeStrip days={days} />);
      await user.tab();
      await user.keyboard('{Home}');
      expect(live()).toHaveTextContent('Thu, 10 Dec 2026: 100% uptime, 288 checks, Operational');
      await user.keyboard('{ArrowRight}');
      expect(live()).toHaveTextContent('Fri, 11 Dec 2026: 97.2% uptime, 288 checks, Degraded');
      await user.keyboard('{ArrowRight}');
      expect(live()).toHaveTextContent('Sat, 12 Dec 2026: 80% uptime, 288 checks, Outage');
    });

    it('End jumps to the last day; arrows clamp at both ends', async () => {
      const user = userEvent.setup();
      render(<UptimeStrip days={days} />);
      await user.tab();
      await user.keyboard('{End}{ArrowRight}{ArrowRight}');
      expect(bars()[4]).toHaveClass('is-active');
      expect(live()).toHaveTextContent('Mon, 14 Dec 2026: 99.99% uptime, 12 checks, Operational');
      await user.keyboard('{Home}{ArrowLeft}{ArrowLeft}');
      expect(bars()[0]).toHaveClass('is-active');
    });

    it('Escape clears the tooltip and the announcement', async () => {
      const user = userEvent.setup();
      render(<UptimeStrip days={days} />);
      await user.tab();
      await user.keyboard('{End}');
      expect(document.querySelector('.strip-tip')).not.toBeNull();
      await user.keyboard('{Escape}');
      expect(document.querySelector('.strip-tip')).toBeNull();
      expect(live()).toHaveTextContent('');
    });

    it('ignores unrelated keys (Tab must keep working) and clears on blur', async () => {
      const user = userEvent.setup();
      render(
        <>
          <UptimeStrip days={days} />
          <button type="button">after</button>
        </>,
      );
      await user.tab();
      await user.keyboard('{End}');
      expect(document.querySelector('.strip-tip')).not.toBeNull();
      await user.tab(); // moves to the next control: the strip must not trap or swallow Tab
      expect(screen.getByRole('button', { name: 'after' })).toHaveFocus();
      expect(document.querySelector('.strip-tip')).toBeNull();
    });
  });

  describe('pointer', () => {
    const rect = (el: HTMLElement) => {
      el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 10, width: 100, height: 10, x: 0, y: 0, toJSON: () => ({}) });
    };
    it('maps the pointer x position to a day and shows its tooltip', () => {
      render(<UptimeStrip days={days} />);
      rect(group());
      fireEvent.pointerMove(group(), { clientX: 30 }); // 30% of 5 bars -> index 1
      const tip = document.querySelector('.strip-tip') as HTMLElement;
      expect(tip).toHaveTextContent('Fri, 11 Dec 2026');
      expect(tip).toHaveTextContent('97.2% uptime');
      expect(tip).toHaveTextContent('288 checks');
      expect(tip.className).toContain('strip-tip');
      expect(bars()[1]).toHaveClass('is-active');
    });

    it('clamps to the first and last bar when the pointer is outside', () => {
      render(<UptimeStrip days={days} />);
      rect(group());
      fireEvent.pointerMove(group(), { clientX: -40 });
      expect(bars()[0]).toHaveClass('is-active');
      fireEvent.pointerMove(group(), { clientX: 500 });
      expect(bars()[4]).toHaveClass('is-active');
    });

    it('anchors the tooltip to the bar centre and flags edges so it stays on screen', () => {
      render(<UptimeStrip days={days} />);
      rect(group());
      fireEvent.pointerMove(group(), { clientX: 1 });
      let tip = document.querySelector('.strip-tip') as HTMLElement;
      expect(tip.dataset.edge).toBe('l');
      expect(tip.style.left).toBe('10%');
      fireEvent.pointerMove(group(), { clientX: 99 });
      tip = document.querySelector('.strip-tip') as HTMLElement;
      expect(tip.dataset.edge).toBe('r');
      expect(tip.style.left).toBe('90%');
      fireEvent.pointerMove(group(), { clientX: 50 });
      tip = document.querySelector('.strip-tip') as HTMLElement;
      expect(tip.dataset.edge).toBe('m');
    });

    it('hides the tooltip when the pointer leaves, and does not spam the live region', () => {
      render(<UptimeStrip days={days} />);
      rect(group());
      fireEvent.pointerMove(group(), { clientX: 30 });
      expect(live()).toHaveTextContent(''); // only keyboard use is announced
      fireEvent.pointerLeave(group());
      expect(document.querySelector('.strip-tip')).toBeNull();
    });

    it('formats big check counts with a thousands separator', () => {
      render(<UptimeStrip days={[mk('2026-12-10', 100, 12345)]} />);
      rect(group());
      fireEvent.pointerMove(group(), { clientX: 10 });
      expect(document.querySelector('.strip-tip')).toHaveTextContent('12,345 checks');
    });
  });
});
