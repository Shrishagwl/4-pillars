# Elevator pitch

## Short version (for the Brightidea field, about 100 words)

When hundreds of smart meters go quiet at once, an electricity distributor has minutes to decide:
is the power out, is the mobile network down, has a meter failed, or has someone tampered with
it? Each needs a different crew, and guessing wrong is expensive. 4 Pillars combines Telstra's
Loss of Connectivity, Network Availability and Location Verification signals with the power
grid's layout to pick the cause, explain why, and choose the cheapest action. On runs it had
never seen, it got the cause right 98-99% of the time and cut avoidable cost per incident from
about $2,900 (sending someone to every silent meter) to $56-72.

## 30-second spoken version

Every smart meter has a Telstra SIM. When a meter goes silent, the distributor sees the same
thing whether the power's out, the network's down, the meter's broken or someone's pulled it
off the wall. Today a lot of those calls end up with a truck going to the wrong place.

We built an engine that listens to Telstra's network signals, lines them up with the power grid,
and works out which of those four it is in seconds, with the evidence, and the cheapest thing to
do about it. We tested it on thousands of simulated outages it had never seen: 98 to 99% right,
power cuts called in 30 seconds, and about 97% less wasted money than sending someone every time.

## One line

Telstra's network signals tell a power company *why* its smart meters went silent, so the right
crew goes out the first time.
