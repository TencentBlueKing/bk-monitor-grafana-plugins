import { dateTime, type DataFrame, type DataQueryRequest, type DataSourceInstanceSettings } from '@grafana/data';
import { getBackendSrv, getTemplateSrv } from '@grafana/runtime';
import { lastValueFrom, of } from 'rxjs';

import TraceDatasource, { QueryUrl } from './datasource';

import type { TraceQuery, TraceSortDirection, TraceSortField } from './types';
import type { QueryOption } from './types/config';

jest.mock('@grafana/runtime', () => ({ getBackendSrv: jest.fn(), getTemplateSrv: jest.fn() }));
jest.mock('common/utils/utils', () => ({ random: () => 'id', t: (message: string) => message }), { virtual: true });

const traces = [
  { trace_id: 'A', start_time: 21_000_000, trace_duration: 300, span_count: 2 },
  { trace_id: 'B', start_time: 39_000_000, trace_duration: 100, span_count: 1 },
  { trace_id: 'C', start_time: 30_000_000, trace_duration: 200, span_count: 3 },
];

const success = (data: unknown) => of({ status: 200, data: { result: true, data } });
const ids = (frame: DataFrame) => Array.from(frame.fields.find(field => field.name === 'trace_id')!.values);

describe('Trace 搜索排序', () => {
  const fetch = jest.fn();
  const datasource = new TraceDatasource({
    url: '/datasource',
    jsonData: { useToken: true, bizId: '2' },
  } as DataSourceInstanceSettings<QueryOption>);

  beforeEach(() => {
    fetch.mockReset();
    (getBackendSrv as jest.Mock).mockReturnValue({ fetch });
    (getTemplateSrv as jest.Mock).mockReturnValue({
      replace: (value: string) => value,
      timeRange: { from: dateTime(1000), to: dateTime(2000) },
    });
  });

  async function query(target: Partial<TraceQuery>) {
    const result = await lastValueFrom(
      datasource.query({
        targets: [{ refId: 'A', app_name: 'test-app', queryType: 'search', ...target }],
        range: { from: dateTime(20000), to: dateTime(40000) },
        scopedVars: {},
      } as DataQueryRequest<TraceQuery>),
    );
    return result.data[0] as DataFrame;
  }

  const cases: Array<[TraceSortField, TraceSortDirection, string[]]> = [
    ['min_start_time', 'asc', ['A', 'C']],
    ['min_start_time', 'desc', ['B', 'C']],
    ['trace_duration', 'asc', ['B', 'C']],
    ['trace_duration', 'desc', ['A', 'C']],
    ['span_count', 'asc', ['B', 'A']],
    ['span_count', 'desc', ['C', 'A']],
  ];

  it.each(cases)('按 %s %s 从整个时间范围取前两条并保留响应顺序', async (sortField, sortDirection, expected) => {
    // 模拟预计算接口先对所有匹配项排序，再应用 Limit。第三条记录也有机会进入前两名。
    fetch.mockImplementation(({ data }) => {
      const [field, direction] = data.sort[0].split(' ');
      const key = (field === 'min_start_time' ? 'start_time' : field) as 'span_count' | 'start_time' | 'trace_duration';
      const sorted = [...traces].sort((a, b) => (a[key] - b[key]) * (direction === 'asc' ? 1 : -1));
      return success({ type: 'pre_calculation', data: sorted.slice(0, data.limit) });
    });
    const frame = await query({ sortField, sortDirection, limit: 2 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `/datasource/trace/${QueryUrl.list_trace}`,
        method: 'POST',
        data: expect.objectContaining({
          sort: [`${sortField} ${sortDirection}`],
          limit: 2,
          start_time: 20,
          end_time: 40,
        }),
      }),
    );
    expect(ids(frame)).toEqual(expected);
    expect(frame.meta?.notices ?? []).toHaveLength(0);
  });

  it('未配置排序的历史查询默认按开始时间降序，结果不足 Limit 时保留全部匹配项', async () => {
    fetch.mockReturnValue(success({ data: [traces[1]] }));
    const frame = await query({ limit: 10, service: ['checkout'], tags: 'region=west' });
    expect(fetch.mock.calls[0][0].data).toMatchObject({
      sort: ['min_start_time desc'],
      limit: 10,
      app_name: 'test-app',
      filters: expect.arrayContaining([
        { key: 'resource.service.name', value: ['checkout'], operator: 'equal' },
        { key: 'region', value: ['west'], operator: 'equal' },
      ]),
    });
    expect(ids(frame)).toEqual(['B']);
  });

  it('原始 Span 查询保留服务端返回顺序，并在表格上提示排序限制', async () => {
    fetch.mockReturnValue(success({ type: 'origin', data: [traces[2], traces[1]] }));
    const frame = await query({ sortField: 'span_count', sortDirection: 'asc', limit: 2 });
    expect(ids(frame)).toEqual(['C', 'B']);
    expect(frame.meta).toMatchObject({
      preferredVisualisationType: 'table',
      notices: [{ severity: 'warning', text: expect.stringMatching(/\S/) }],
    });
  });

  it('通过 Trace ID 查询详情时不发送列表排序或 Limit', async () => {
    fetch.mockReturnValue(success([]));
    await query({ queryType: undefined, query: 'trace-1', sortField: 'span_count', sortDirection: 'asc', limit: 2 });
    const [request] = fetch.mock.calls[0];
    expect(request).toMatchObject({
      method: 'POST',
      url: `/datasource/trace/${QueryUrl.get_trace_detail}`,
      data: { trace_id: 'trace-1' },
    });
    expect(request.data).not.toHaveProperty('sort');
    expect(request.data).not.toHaveProperty('limit');
  });
});
