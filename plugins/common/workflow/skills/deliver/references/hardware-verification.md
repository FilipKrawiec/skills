# Hardware verification

The project owns shared hardware verification: its test command holds one machine-wide advisory lock per device (one path per device across checkouts, several taken in a consistent order) for the whole run, setup and cleanup too. Check slots limit gates, not devices.
