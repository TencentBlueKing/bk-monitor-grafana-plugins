import { fireEvent, screen } from '@testing-library/dom';
import React from 'react';
import ReactDOM from 'react-dom';
import { act } from 'react-dom/test-utils';

import { SearchForm } from './SearchForm';

import type { TraceQuery } from '../types';

// Grafana 运行时提供 React 18，本仓的 React 17 测试环境缺少 Tooltip 使用的 useId。
jest.mock('react', () => {
  const react = jest.requireActual('react');
  let id = 0;
  return { ...react, useId: react.useId ?? (() => react.useState(() => String(++id))[0]) };
});

test('未配置排序时默认最近开始，保存并重开后恢复字段和方向', () => {
  const container = document.body.appendChild(document.createElement('div'));
  const onChange = jest.fn();
  const datasource = Object.create(null);
  const show = (query: TraceQuery) => {
    act(() => {
      ReactDOM.render(
        <SearchForm
          datasource={datasource}
          query={query}
          onChange={onChange}
        />,
        container,
      );
    });
  };
  const query: TraceQuery = { refId: 'A', queryType: 'search', limit: 300 };
  try {
    show(query);
    expect(screen.getByText('开始时间')).toBeTruthy();
    expect(screen.getByRole('radio', { name: '降序', checked: true })).toBeTruthy();

    act(() => {
      fireEvent.keyDown(screen.getByRole('combobox', { name: '排序字段' }), { key: 'ArrowDown' });
    });
    expect(screen.getByText('Trace 耗时')).toBeTruthy();
    act(() => {
      fireEvent.click(screen.getByText('Span 数'));
    });
    expect(onChange).toHaveBeenLastCalledWith({ ...query, sortField: 'span_count' });
    show(onChange.mock.lastCall[0]);

    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: '升序' }));
    });
    expect(onChange).toHaveBeenLastCalledWith({ ...query, sortField: 'span_count', sortDirection: 'asc' });
    const savedQuery = JSON.stringify(onChange.mock.lastCall[0]);
    ReactDOM.unmountComponentAtNode(container);
    show(JSON.parse(savedQuery));
    expect(screen.getByText('Span 数')).toBeTruthy();
    expect(screen.getByRole('radio', { name: '升序', checked: true })).toBeTruthy();
  } finally {
    ReactDOM.unmountComponentAtNode(container);
    container.remove();
  }
});
