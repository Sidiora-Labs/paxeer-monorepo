import React from 'react';

import { TableBody, TableCell, TableColumnHeader, TableHeader, TableRoot, TableRow } from 'toolkit/chakra/table';
import type { TimeChartItem } from 'toolkit/components/charts';
import { formatDate } from 'ui/shared/chart/utils';
import { TableCard } from 'ui/shared/scan';

interface Props {
  items: Array<TimeChartItem>;
  units?: string;
}

const ChartFigures = ({ items, units }: Props) => {
  const [ pageSize, setPageSize ] = React.useState(25);
  const [ current, setCurrent ] = React.useState(1);
  const rows = React.useMemo(() => [ ...items ].sort((a, b) => b.date.getTime() - a.date.getTime()), [ items ]);
  const pageCount = Math.ceil(rows.length / pageSize);
  const page = Math.min(current, pageCount);
  const resetPage = () => setCurrent(1);
  const changeSize = (size: number) => {
    setPageSize(size);
    resetPage();
  };

  return (
    <TableCard
      summary={ `${ rows.length.toLocaleString() } ${ rows.length === 1 ? 'record' : 'records' }` }
      pagination={{
        page, pageCount, resetPage,
        hasPages: pageCount > 1,
        hasNextPage: page < pageCount,
        canGoBackwards: page > 1,
        isLoading: false,
        isVisible: true,
        onPrevPageClick: () => setCurrent(page - 1),
        onNextPageClick: () => setCurrent(page + 1),
        onLastPageClick: () => setCurrent(pageCount),
      }}
      pageSize={{ value: pageSize, onValueChange: changeSize }}
    >
      <TableRoot variant="scan" tableLayout="auto">
        <TableHeader><TableRow>
          <TableColumnHeader>Date</TableColumnHeader>
          <TableColumnHeader isNumeric>Value{ units && ` (${ units })` }</TableColumnHeader>
        </TableRow></TableHeader>
        <TableBody>
          { rows.slice((page - 1) * pageSize, page * pageSize).map(({ date, date_to: end, value, isApproximate }) => (
            <TableRow key={ date.getTime() }>
              <TableCell whiteSpace="nowrap">
                { formatDate(date) }
                { end && end > date && ` – ${ formatDate(end) }` }
              </TableCell>
              <TableCell isNumeric whiteSpace="nowrap">
                { isApproximate && '≈ ' }{ value.toLocaleString(undefined, { maximumSignificantDigits: 17 }) }
              </TableCell>
            </TableRow>
          )) }
        </TableBody>
      </TableRoot>
    </TableCard>
  );
};

export default React.memo(ChartFigures);
