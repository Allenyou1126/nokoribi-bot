export function* zip<A, B>(
    ia: Iterable<A>,
    ib: Iterable<B>
): Generator<[A | undefined, B | undefined]> {
    const ita = ia[Symbol.iterator]();
    const itb = ib[Symbol.iterator]();
    while (true) {
        const ra = ita.next();
        const rb = itb.next();
        if (ra.done && rb.done) {
            return;
        }
        const va = ra.done ? undefined : ra.value;
        const vb = rb.done ? undefined : rb.value;
        yield [va, vb];
    }
}
