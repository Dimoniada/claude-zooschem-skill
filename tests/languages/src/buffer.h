#ifndef BUFFER_H
#define BUFFER_H
typedef struct Buffer {
    char *data;
    int (*grow)(struct Buffer *b, int n);
} Buffer;

int buffer_append(Buffer *b, const char *s);
void buffer_free(Buffer *b);
#endif
