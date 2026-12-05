import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SculptBrushType } from '../core/project/types';
import { SCULPT_BRUSH_DEFS } from '../core/mesh/sculptBrushes';
import { SculptBrushLibrary } from './SculptBrushLibrary';

function StatefulLibrary({
  compact = false,
  onSelect = vi.fn(),
}: {
  compact?: boolean;
  onSelect?: (brush: SculptBrushType) => void;
}) {
  const [selectedBrush, setSelectedBrush] = useState<SculptBrushType>('draw');
  return (
    <SculptBrushLibrary
      selectedBrush={selectedBrush}
      compact={compact}
      onSelectBrush={(brush) => {
        onSelect(brush);
        setSelectedBrush(brush);
      }}
    />
  );
}

describe('SculptBrushLibrary', () => {
  it('renders a distinct illustrative thumbnail and label for every real brush', () => {
    render(<StatefulLibrary />);

    expect(screen.getAllByRole('button')).toHaveLength(SCULPT_BRUSH_DEFS.length);
    const effectSilhouettes = new Set<string>();
    for (const brush of SCULPT_BRUSH_DEFS) {
      const thumbnail = screen.getByTestId(`sculpt-brush-thumbnail-${brush.id}`);
      expect(thumbnail).toHaveAttribute('viewBox', '0 0 96 64');
      expect(screen.getByTestId(`sculpt-brush-${brush.id}`).getAttribute('aria-label')).toContain(
        brush.label,
      );
      effectSilhouettes.add(
        Array.from(thumbnail.querySelectorAll('g path'))
          .map((path) => path.getAttribute('d'))
          .join('|'),
      );
    }
    expect(effectSilhouettes.size).toBe(SCULPT_BRUSH_DEFS.length);
  });

  it('activates the selected brush immediately and reports its real id', () => {
    const onSelect = vi.fn();
    render(<StatefulLibrary onSelect={onSelect} />);

    const drawButton = screen.getByTestId('sculpt-brush-draw');
    const stripsButton = screen.getByTestId('sculpt-brush-clay_strips');
    expect(drawButton).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(stripsButton);

    expect(onSelect).toHaveBeenCalledWith('clay_strips');
    expect(stripsButton).toHaveAttribute('aria-pressed', 'true');
    expect(drawButton).toHaveAttribute('aria-pressed', 'false');
  });

  it('uses a touch-friendly single-column layout in compact mode', () => {
    render(<StatefulLibrary compact />);

    const library = screen.getByTestId('sculpt-brush-library');
    expect(library).toHaveAttribute('data-compact', 'true');
    expect(library).toHaveClass('grid-cols-1');
    expect(screen.getByTestId('sculpt-brush-draw')).toHaveClass('min-h-[72px]');
  });
});
