import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MaterialPreviewControls } from './MaterialPreviewControls';

describe('MaterialPreviewControls', () => {
  it('updates the background and ambient-light settings from the panel', () => {
    const onChangeBackgroundMode = vi.fn();
    const onChangeEnvironmentRotation = vi.fn();
    const onChangeEnvironmentIntensity = vi.fn();

    render(
      <MaterialPreviewControls
        backgroundMode="default"
        backgroundColor="#15181e"
        environmentRotation={0}
        environmentIntensity={1}
        onChangeBackgroundMode={onChangeBackgroundMode}
        onChangeBackgroundColor={vi.fn()}
        onChangeEnvironmentRotation={onChangeEnvironmentRotation}
        onChangeEnvironmentIntensity={onChangeEnvironmentIntensity}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Ajustes de entorno de materiales' }),
    );
    expect(
      screen.getByRole('dialog', { name: 'Ajustes de entorno de materiales' })
        .parentElement,
    ).toBe(document.body);
    fireEvent.click(screen.getByRole('button', { name: 'Transparente' }));
    fireEvent.change(screen.getByLabelText('Giro de luz de ambiente'), {
      target: { value: '45' },
    });
    fireEvent.change(screen.getByLabelText('Intensidad de luz de ambiente'), {
      target: { value: '1.5' },
    });

    expect(onChangeBackgroundMode).toHaveBeenCalledWith('transparent');
    expect(onChangeEnvironmentRotation).toHaveBeenCalledWith(45);
    expect(onChangeEnvironmentIntensity).toHaveBeenCalledWith(1.5);
  });
});
