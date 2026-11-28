UPDATE perps.orders AS o
SET status = 'filled', closed_block = executed.block
FROM (
    SELECT order_id, max(block) AS block
    FROM perps.order_events
    WHERE kind = 'executed'
    GROUP BY order_id
) AS executed
WHERE o.order_id = executed.order_id
    AND o.order_type IN (2, 3, 4, 5)
    AND o.status IN ('active', 'triggered');

UPDATE perps.orders AS o
SET status = 'cancelled'
WHERE o.order_type IN (2, 3, 4, 5) AND o.status = 'filled'
    AND EXISTS (
        SELECT 1 FROM perps.order_events AS e
        WHERE e.order_id = o.order_id AND e.kind = 'cancelled' AND e.block = o.closed_block
    );

UPDATE perps.orders AS o
SET remaining_size_usd = fills.remaining,
    status = CASE WHEN fills.remaining = 0 THEN 'filled' ELSE o.status END,
    closed_block = CASE WHEN fills.remaining = 0 THEN fills.block ELSE o.closed_block END
FROM (
    SELECT orders.order_id,
        greatest(0, orders.size_usd - sum(CASE WHEN f.price > 0 THEN
            div(f.size_usd * orders.limit_price, nullif(f.price, 0))
                + CASE WHEN mod(f.size_usd * orders.limit_price, nullif(f.price, 0)) > 0 THEN 1 ELSE 0 END
            ELSE f.size_usd END)) AS remaining,
        max(f.block) AS block
    FROM perps.orders AS orders
    JOIN perps.fills AS f ON f.maker_order_id = orders.order_id OR f.taker_order_id = orders.order_id
    WHERE orders.order_type IN (0, 1) AND orders.limit_price > 0
        AND orders.status IN ('active', 'triggered') AND orders.projected_from IS NULL
    GROUP BY orders.order_id, orders.size_usd
) AS fills
WHERE o.order_id = fills.order_id
    AND (o.remaining_size_usd, o.status, o.closed_block) IS DISTINCT FROM
        (fills.remaining, CASE WHEN fills.remaining = 0 THEN 'filled' ELSE o.status END,
            CASE WHEN fills.remaining = 0 THEN fills.block ELSE o.closed_block END);
