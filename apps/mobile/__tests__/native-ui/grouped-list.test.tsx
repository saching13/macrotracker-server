import { AppText, GroupedList } from '@macrotracker/native-ui';
import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

const show = (
  sections: { key: string; title: string; data: readonly string[] }[],
  header?: ReactNode,
  room?: number,
) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <GroupedList
        sections={sections}
        keyOf={(x) => x}
        renderRow={(x) => <AppText>{x}</AppText>}
        empty={<AppText>Nothing yet</AppText>}
        header={header}
        bottomRoom={room}
      />
    </SafeAreaProvider>,
  );

it('shows each section’s title and rows, on a card with separators between them', async () => {
  await show([
    { key: 'a', title: 'This week', data: ['one', 'two', 'three'] },
    { key: 'b', title: 'Last week', data: ['four'] },
  ]);
  expect(screen.getByRole('header', { name: 'This week' })).toBeTruthy(); // not uppercased
  expect(screen.getByRole('header', { name: 'Last week' })).toBeTruthy();
  expect(screen.getAllByTestId('separator')).toHaveLength(2);
  const corners = screen.getAllByTestId('grouped-row').map((row) => {
    const { borderTopLeftRadius: top, borderBottomRightRadius: bottom } = Object.assign(
      {},
      ...[row.props.style].flat(9),
    ) as Record<string, number>;
    return [top, bottom];
  });
  expect(corners).toEqual([
    [26, 0],
    [0, 0],
    [0, 26],
    [26, 26],
  ]);
});

it('leaves room under the last row for what floats over the list', async () => {
  const padding = () => {
    const list = screen.getByTestId('grouped-list');
    return (list.props.contentContainerStyle as { paddingBottom: number }).paddingBottom;
  };
  await show([{ key: 'a', title: 'A', data: ['one'] }]);
  const usual = padding();
  await screen.unmount();
  await show([{ key: 'a', title: 'A', data: ['one'] }], undefined, 64);
  expect(padding()).toBe(usual + 64);
});

it('says so when it’s empty, under the header', async () => {
  await show([], <AppText>Not saved</AppText>);
  expect(screen.getByText('Nothing yet')).toBeTruthy();
  expect(screen.getByText('Not saved')).toBeTruthy();
});

it('renders only the first rows of a long list', async () => {
  await show([{ key: 'a', title: 'All', data: Array.from({ length: 2000 }, (_, i) => `row ${i}`) }]);
  expect(screen.getByText('row 0')).toBeTruthy();
  expect(screen.getAllByTestId('grouped-row').length).toBeLessThan(100);
});
