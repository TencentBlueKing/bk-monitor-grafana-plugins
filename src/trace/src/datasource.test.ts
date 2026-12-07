import type { DataQueryRequest, DataSourceInstanceSettings } from '@grafana/data';
import { getBackendSrv, getTemplateSrv } from '@grafana/runtime';
import { lastValueFrom, of } from 'rxjs';

import TraceDatasource from './datasource';
import type { TraceQuery } from './types';
import type { QueryOption } from './types/config';

jest.mock('@grafana/runtime', () => ({ getBackendSrv: jest.fn(), getTemplateSrv: jest.fn() }));
jest.mock('common/utils/utils', () => ({ random: () => 'test', t: (key: string) => key }), { virtual: true });

const traces = [
  { trace_id: 'slow', start_time: 1000, trace_duration: 500 },
  { trace_id: 'recent', start_time: 2000, trace_duration: 100 },
];

function search(sortBy?: TraceQuery['sortBy'], type = 'pre_calculation', data = traces) {
  const fetch = jest.fn(() => of({ status: 200, data: { result: true, data: { data, type } } }));
  (getBackendSrv as jest.Mock).mockReturnValue({ fetch });
  (getTemplateSrv as jest.Mock).mockReturnValue({
    replace: (value: string) => value,
    timeRange: { from: { unix: () => 0 }, to: { unix: () => 10 } },
  });
  const datasource = new TraceDatasource({ jsonData: {} } as DataSourceInstanceSettings<QueryOption>);
  const response = lastValueFrom(
    datasource.query({
      targets: [{ refId: 'A', queryType: 'search', app_name: 'demo', limit: 2, sortBy }],
      scopedVars: {},
    } as DataQueryRequest<TraceQuery>),
  );
  return { fetch, response };
}

it('requests duration order with the limit and preserves server order in the table', async () => {
  const { fetch, response } = search('trace_duration');
  const [table] = (await response).data;
  expect(fetch).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ sort: ['trace_duration desc'], limit: 2 }),
    }),
  );
  expect(table.fields[0].values.toArray()).toEqual(['slow', 'recent']);
});

it.each([undefined, 'start_time'] as const)('keeps recent-first ordering for %s', async sortBy => {
  const { fetch, response } = search(sortBy);
  const [table] = (await response).data;
  expect(fetch).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ sort: undefined, limit: 2 }),
    }),
  );
  expect(table.fields[0].values.toArray()).toEqual(['recent', 'slow']);
});

it('reports when raw spans cannot provide the slowest traces', async () => {
  await expect(search('trace_duration', 'origin').response).rejects.toThrow('原始 Span');
});

it('returns an empty table for empty fallback results', async () => {
  const { data } = await search('trace_duration', 'origin', []).response;
  expect(data[0].length).toBe(0);
});
