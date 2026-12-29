# Market scanner

The web scanner uses the synced Angel One instrument master to search contracts by symbol/name, exchange and segment. Users can select up to 50 returned contracts and request a FULL quote snapshot through the authenticated read-only market-data route.

## Safety and data limitations

- Scanner output is a quote snapshot, not a continuous WebSocket stream.
- Quotes can be stale outside market hours or when an exchange feed timestamp is old.
- Availability depends on Angel One market-data permissions and contract support.
- The scanner sorts returned snapshots by reported percentage change; it does not issue trading recommendations or ML signals.
- No order placement or order modification endpoint is used.
