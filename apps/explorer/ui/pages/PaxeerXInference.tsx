import { Box, Card, chakra, Flex, Text } from '@chakra-ui/react';
import { useQuery } from '@tanstack/react-query';
import React from 'react';

import type { InferenceDeal, InferenceRoom, InferenceReceipt, InferenceMethod } from 'lib/api/services/general/paxeerXInference';
import {
  GENERAL_API_PAXEER_X_INFERENCE_RESOURCES,
  inferenceQueryKey, isInferenceId, isInferenceInactive, parseInferencePayload, paxeerXInference,
} from 'lib/api/services/general/paxeerXInference';
import { Button } from 'toolkit/chakra/button';
import { Input } from 'toolkit/chakra/input';
import { TableBody, TableCell, TableColumnHeader, TableHeader, TableRoot, TableRow } from 'toolkit/chakra/table';
import { Tag } from 'toolkit/chakra/tag';
import IconSvg from 'ui/shared/IconSvg';
import { DetailCard, DetailGroup, DetailRow, EmptyState, Footnote, TableCard, TitleRow } from 'ui/shared/scan';

const count = (value: string) => BigInt(value).toLocaleString('en-US');
const percent = (bps: number) => `${ bps / 100 }%`;

function Identifier({ value }: { value: string }) {
  return <Text as="span" fontFamily="mono" textStyle="xs" title={ value }>{ value.slice(0, 10) }…{ value.slice(-8) }</Text>;
}

export function InferenceRoomsTable({ rooms, onSelect }: { rooms: Array<InferenceRoom>; onSelect: (id: string) => void }) {
  const handleRoom = React.useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    onSelect(event.currentTarget.value);
  }, [ onSelect ]);

  return (
    <TableCard
      summary={ `${ rooms.length } inference rooms` }
      note="Select a room to inspect its market profile. Peer and settlement totals are unavailable in the room view."
    >
      <Box overflowX="auto" maxW="100%" tabIndex={ 0 } role="region"
        _focusVisible={{ outlineOffset: 'calc(-1 * var(--chakra-border-widths-2))' }} aria-label="Inference rooms">
        <TableRoot variant="scan" minW="980px" tableLayout="auto" aria-label="Inference rooms">
          <TableHeader>
            <TableRow>
              <TableColumnHeader>Room / model</TableColumnHeader>
              <TableColumnHeader>Host</TableColumnHeader>
              <TableColumnHeader isNumeric>Peers</TableColumnHeader>
              <TableColumnHeader isNumeric>Open asks</TableColumnHeader>
              <TableColumnHeader isNumeric>Settled tokens</TableColumnHeader>
              <TableColumnHeader>State</TableColumnHeader>
            </TableRow>
          </TableHeader>
          <TableBody>
            { rooms.map((room) => (
              <TableRow key={ room.room_id } data-room={ room.room_id }>
                <TableCell>
                  <Button variant="plain" size="sm" value={ room.room_id } onClick={ handleRoom } aria-label={ `Open room ${ room.room_id }` }>
                    <Identifier value={ room.room_id }/>
                  </Button>
                  <Text color="text.secondary" textStyle="xs">Model <Identifier value={ room.model_digest }/></Text>
                </TableCell>
                <TableCell><Identifier value={ room.host_key }/></TableCell>
                <TableCell isNumeric title="Peer count is not included in the room view">—</TableCell>
                <TableCell isNumeric fontFamily="mono">{ room.open_asks.length }</TableCell>
                <TableCell isNumeric title="Settled tokens are available per deal below">—</TableCell>
                <TableCell><Tag variant="outlined">{ room.state === 0 ? 'Open' : 'Closed' }</Tag></TableCell>
              </TableRow>
            )) }
          </TableBody>
        </TableRoot>
      </Box>
      { rooms.length === 0 && <EmptyState description="There are no inference rooms."/> }
    </TableCard>
  );
}

function RoomDetails({ room }: { room: InferenceRoom }) {
  return (
    <DetailCard>
      <Text as="h2" fontSize="15px" fontWeight="semibold" mb={ 2 }>Room profile</Text>
      <DetailGroup>
        <DetailRow label="Room"><Identifier value={ room.room_id }/></DetailRow>
        <DetailRow label="Model"><Identifier value={ room.model_digest }/></DetailRow>
        <DetailRow label="Runtime"><Identifier value={ room.runtime_digest }/></DetailRow>
        <DetailRow label="Host"><Identifier value={ room.host_key }/></DetailRow>
      </DetailGroup>
      <DetailGroup>
        <DetailRow label="Open asks">{ room.open_asks.length }</DetailRow>
        <DetailRow label="Open bids">{ room.open_bids.length }</DetailRow>
        <DetailRow label="Lap size">{ count(room.profile.lap_size_tokens) } tokens</DetailRow>
        <DetailRow label="Challenge window">{ count(room.profile.challenge_window_blocks) } blocks</DetailRow>
        <DetailRow label="Minimum bond">{ count(room.profile.minimum_bond) }</DetailRow>
      </DetailGroup>
    </DetailCard>
  );
}

export function InferenceDealPanel({ deal, room }: { deal: InferenceDeal; room?: InferenceRoom }) {
  const profile = room?.room_id === deal.room_id ? room.profile : undefined;
  const totalLayers = deal.layers[deal.layers.length - 1].end_layer;
  const peerBps = profile ? 10000 - profile.host_share_bps - profile.protocol_share_bps : undefined;

  return (
    <DetailCard>
      <Text as="h2" data-deal={ deal.deal_id } fontSize="15px" fontWeight="semibold" mb={ 2 }>Deal</Text>
      <DetailGroup>
        <DetailRow label="Deal ID"><Identifier value={ deal.deal_id }/></DetailRow>
        <DetailRow label="Room"><Identifier value={ deal.room_id }/></DetailRow>
        <DetailRow label="Ask"><Identifier value={ deal.ask_id }/></DetailRow>
        <DetailRow label="Roster"><Identifier value={ deal.roster_digest }/></DetailRow>
        <DetailRow label="State"><Tag variant="outlined">{ deal.state === 0 ? 'Open' : 'Settled' }</Tag></DetailRow>
      </DetailGroup>
      <DetailGroup>
        <DetailRow label="Price / 1,000 tokens">{ count(deal.agreed_price_per_thousand_tokens) }</DetailRow>
        <DetailRow label="Settled tokens">{ count(deal.settled_tokens) }</DetailRow>
        <DetailRow label="Amount owed"><Text overflowWrap="anywhere">{ count(deal.settled_amount_owed) }</Text></DetailRow>
        <DetailRow label="Payout split">
          { profile && peerBps !== undefined ? (
            <Flex gap={ 2 } flexWrap="wrap" data-payout-split>
              <Tag variant="outlined">Host { percent(profile.host_share_bps) }</Tag>
              <Tag variant="outlined">Protocol { percent(profile.protocol_share_bps) }</Tag>
              <Tag colorPalette="blue">Peer pool { percent(peerBps) }</Tag>
            </Flex>
          ) : <Text>Payout shares are unavailable until the room profile loads.</Text> }
        </DetailRow>
      </DetailGroup>
      <Box overflowX="auto" maxW="100%" tabIndex={ 0 } role="region"
        _focusVisible={{ outlineOffset: 'calc(-1 * var(--chakra-border-widths-2))' }} aria-label="Deal layer split">
        <TableRoot variant="scan" minW="820px" tableLayout="auto" aria-label="Deal layer split"
          css={{ '& tr > :first-child': { position: 'sticky', left: 0, bg: 'bg.surface' } }}>
          <TableHeader>
            <TableRow>
              <TableColumnHeader>Bid</TableColumnHeader>
              <TableColumnHeader isNumeric>First layer</TableColumnHeader>
              <TableColumnHeader isNumeric>End layer (exclusive)</TableColumnHeader>
              <TableColumnHeader isNumeric>Peer pool weight</TableColumnHeader>
            </TableRow>
          </TableHeader>
          <TableBody>
            { deal.layers.map((layer) => (
              <TableRow key={ layer.bid_id } data-bid={ layer.bid_id }>
                <TableCell><Identifier value={ layer.bid_id }/></TableCell>
                <TableCell isNumeric>{ layer.first_layer }</TableCell>
                <TableCell isNumeric>{ layer.end_layer }</TableCell>
                <TableCell isNumeric fontFamily="mono">{ layer.end_layer - layer.first_layer } / { totalLayers }</TableCell>
              </TableRow>
            )) }
          </TableBody>
        </TableRoot>
      </Box>
    </DetailCard>
  );
}

export function InferenceReceiptsTable({ receipts }: { receipts: Array<InferenceReceipt> }) {
  return (
    <TableCard summary={ `${ receipts.length } receipt batches` } note="Countersigned lap batches for the selected deal">
      <Box overflowX="auto" maxW="100%" tabIndex={ 0 } role="region"
        _focusVisible={{ outlineOffset: 'calc(-1 * var(--chakra-border-widths-2))' }} aria-label="Inference receipt batches">
        <TableRoot variant="scan" minW="820px" tableLayout="auto" aria-label="Inference receipt batches">
          <TableHeader>
            <TableRow>
              <TableColumnHeader>Batch digest</TableColumnHeader>
              <TableColumnHeader isNumeric>First lap</TableColumnHeader>
              <TableColumnHeader isNumeric>Last lap</TableColumnHeader>
              <TableColumnHeader isNumeric>Cumulative tokens</TableColumnHeader>
              <TableColumnHeader isNumeric>Countersign quorum</TableColumnHeader>
            </TableRow>
          </TableHeader>
          <TableBody>
            { receipts.map((receipt) => (
              <TableRow key={ receipt.batch_digest } data-receipt={ receipt.batch_digest }>
                <TableCell><Identifier value={ receipt.batch_digest }/></TableCell>
                <TableCell isNumeric fontFamily="mono">{ count(receipt.first_lap_index) }</TableCell>
                <TableCell isNumeric fontFamily="mono">{ count(receipt.last_lap_index) }</TableCell>
                <TableCell isNumeric fontFamily="mono">{ count(receipt.cumulative_tokens) }</TableCell>
                <TableCell isNumeric>{ receipt.countersign_quorum }</TableCell>
              </TableRow>
            )) }
          </TableBody>
        </TableRoot>
      </Box>
      { receipts.length === 0 && <EmptyState description="There are no receipt batches for this deal."/> }
    </TableCard>
  );
}

async function readActiveInference<M extends InferenceMethod>(method: M, id: string | undefined, signal: AbortSignal) {
  const result = await paxeerXInference(method, id, signal);
  if (isInferenceInactive(result)) throw new Error('Inference market is not active on this network.');
  return result;
}

// The generic RPC helper discards the HTTP status. Only the rooms endpoint treats 404 as empty.
async function readRooms({ signal }: { signal: AbortSignal }) {
  const { path, rpcMethod } = GENERAL_API_PAXEER_X_INFERENCE_RESOURCES.paxeer_x_inference_rooms;
  const response = await fetch(`/explorer${ path }`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    signal,
    body: JSON.stringify({ method: rpcMethod, params: [] }),
  });
  if (response.status === 503) {
    const payload: unknown = await response.json();
    if (payload && typeof payload === 'object' && 'error' in payload && payload.error === 'Inference is not configured') {
      return parseInferencePayload(rpcMethod, { state: 'not_active', code: 'inference_program_not_configured' });
    }
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Inference data is unavailable.');
  return parseInferencePayload(rpcMethod, await response.json());
}

export default function PaxeerXInference() {
  const dealInputRef = React.useRef<HTMLInputElement>(null);
  const [ selectedRoom, setSelectedRoom ] = React.useState<string>();
  const [ dealInput, setDealInput ] = React.useState('');
  const [ dealId, setDealId ] = React.useState<string>();
  const [ inputError, setInputError ] = React.useState(false);
  const rooms = useQuery({
    queryKey: inferenceQueryKey('px_getInferenceRooms'),
    queryFn: readRooms,
    enabled: (query) => !isInferenceInactive(query.state.data),
    staleTime: (query) => isInferenceInactive(query.state.data) ? Infinity : 15000,
    retry: false,
  });
  const inactive = isInferenceInactive(rooms.data);
  const deal = useQuery({
    queryKey: inferenceQueryKey('px_getInferenceDeal', dealId),
    queryFn: ({ signal }) => readActiveInference('px_getInferenceDeal', dealId, signal),
    enabled: !inactive && Boolean(dealId),
    retry: false,
  });
  const roomId = selectedRoom ?? deal.data?.room_id;
  const room = useQuery({
    queryKey: inferenceQueryKey('px_getInferenceRoom', roomId),
    queryFn: ({ signal }) => readActiveInference('px_getInferenceRoom', roomId, signal),
    enabled: !inactive && Boolean(roomId),
    retry: false,
  });
  const dealRoomId = deal.data?.room_id;
  const dealRoom = useQuery({
    queryKey: inferenceQueryKey('px_getInferenceRoom', dealRoomId),
    queryFn: ({ signal }) => readActiveInference('px_getInferenceRoom', dealRoomId, signal),
    enabled: !inactive && Boolean(dealRoomId),
    retry: false,
  });
  const receipts = useQuery({
    queryKey: inferenceQueryKey('px_getInferenceReceipts', dealId),
    queryFn: ({ signal }) => readActiveInference('px_getInferenceReceipts', dealId, signal),
    enabled: !inactive && Boolean(deal.data),
    retry: false,
  });

  const refetchDeal = deal.refetch;
  const handleDeal = React.useCallback((event: React.FormEvent) => {
    event.preventDefault();
    const id = dealInput.trim();
    setInputError(!isInferenceId(id));
    if (isInferenceId(id)) {
      if (id === dealId) void refetchDeal();
      else setDealId(id);
    } else {
      dealInputRef.current?.focus();
    }
  }, [ dealInput, dealId, refetchDeal ]);
  const handleDealInput = React.useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    setDealInput(event.target.value);
    if (isInferenceId(event.target.value.trim())) setInputError(false);
  }, []);

  return (
    <Flex direction="column" gap={ 5 } minW={ 0 }>
      <TitleRow kind="Inference" icon={ <IconSvg name="networks" color="accent" boxSize={ 7 }/> }/>
      { inactive ? <Text>The inference market is not active on this network.</Text> : (
        <>
          { rooms.isPending && <Text role="status">Loading inference rooms…</Text> }
          { rooms.isError && <Text role="alert">Could not load inference rooms. Please try again.</Text> }
          { rooms.data === null && !rooms.isError && <EmptyState description="No inference rooms on this network yet."/> }
          { rooms.data && !isInferenceInactive(rooms.data) && <InferenceRoomsTable rooms={ rooms.data } onSelect={ setSelectedRoom }/> }
          { roomId && room.isPending && <Text role="status">Loading room profile…</Text> }
          { roomId && room.isError && <Text role="alert">Could not load the room profile.</Text> }
          { room.data && <RoomDetails room={ room.data }/> }
          <Card.Root p={ 4 }><Box as="form" onSubmit={ handleDeal }>
            <chakra.label htmlFor="inference-deal" display="block" mb={ 2 } textStyle="sm">Deal ID</chakra.label>
            <Text id="inference-deal-hint" textStyle="small" color="text.secondary" mb={ 2 }>64 lowercase hexadecimal characters</Text>
            <Flex gap={ 3 } flexWrap="wrap">
              <Input ref={ dealInputRef } id="inference-deal" name="deal_id" value={ dealInput } onChange={ handleDealInput }
                autoCorrect="off" autoCapitalize="none" spellCheck={ false } enterKeyHint="search"
                fontFamily="mono" maxLength={ 64 }
                aria-invalid={ inputError } aria-describedby={ inputError ? 'inference-deal-hint inference-deal-error' : 'inference-deal-hint' }
                flex="1 1 var(--chakra-spacing-65)" minW={ 0 }/>
              <Button type="submit">Look up deal</Button>
            </Flex>
            { inputError && <Text id="inference-deal-error" role="alert">Enter a nonzero deal ID of 64 lowercase hexadecimal characters.</Text> }
          </Box></Card.Root>
          { dealId && deal.isPending && <Text role="status">Loading deal…</Text> }
          { dealId && deal.isError && <Text role="alert">Could not load this deal. Check the ID and try again.</Text> }
          { deal.data && <InferenceDealPanel deal={ deal.data } room={ dealRoom.data }/> }
          { deal.data && dealRoom.isError && <Text role="alert">Could not load the payout profile.</Text> }
          { deal.data && receipts.isPending && <Text role="status">Loading receipt batches…</Text> }
          { deal.data && receipts.isError && <Text role="alert">Could not load receipt batches.</Text> }
          { receipts.data && deal.data && <InferenceReceiptsTable receipts={ receipts.data }/> }
        </>
      ) }
      <Footnote>Room markets, layer assignments and settled receipt batches.</Footnote>
    </Flex>
  );
}
