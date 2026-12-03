#include "buffer.h"
#include <stdlib.h>

static int grow_to(Buffer *b, int n)
{
    if (n > 0) { return realloc(b->data, n) != NULL; }
    return 0;
}

int buffer_append(Buffer *b, const char *s) {
    /* buffer_free( in a comment { */
    return grow_to(b, 16);
}

void
buffer_free(Buffer *b) {
    free(b->data);
}
