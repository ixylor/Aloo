#include "alloo_binary.h"

#if defined(__wasm__)

#include <stdbool.h>

enum { PAGE_SIZE = 65536, ALIGNMENT = 8, HEAP_LIMIT = 128 * 1024 * 1024 };

typedef struct block {
    _Alignas(ALIGNMENT) size_t size;
    struct block *next;
    bool free;
} block;

_Static_assert(sizeof(block) % ALIGNMENT == 0, "Block header must preserve alignment.");

extern unsigned char __heap_base;
static block *head;
static block *tail;
static size_t top;

void *alloo_alloc(size_t size) {
    if (size == 0 || size > HEAP_LIMIT - ALIGNMENT) {
        return NULL;
    }
    size = (size + ALIGNMENT - 1) & ~(size_t)(ALIGNMENT - 1);

    for (block *entry = head; entry != NULL; entry = entry->next) {
        if (!entry->free || entry->size < size) {
            continue;
        }
        if (entry->size - size >= sizeof(block) + ALIGNMENT) {
            block *rest = (block *)((uintptr_t)entry + sizeof(block) + size);
            *rest = (block){ entry->size - size - sizeof(block), entry->next, true };
            if (tail == entry) {
                tail = rest;
            }
            entry->next = rest;
            entry->size = size;
        }
        entry->free = false;
        return (void *)((uintptr_t)entry + sizeof(block));
    }

    if (top == 0) {
        top = ((uintptr_t)&__heap_base + ALIGNMENT - 1) & ~(uintptr_t)(ALIGNMENT - 1);
    }
    const bool extend_tail = tail != NULL && tail->free;
    const size_t start = extend_tail ? (uintptr_t)tail : top;
    if (size > HEAP_LIMIT - sizeof(block) || start > HEAP_LIMIT - sizeof(block) - size) {
        return NULL;
    }
    const size_t end = start + sizeof(block) + size;
    const size_t pages = (end + PAGE_SIZE - 1) / PAGE_SIZE;
    const size_t current = __builtin_wasm_memory_size(0);
    if (pages > current && __builtin_wasm_memory_grow(0, pages - current) == (size_t)-1) {
        return NULL;
    }

    block *entry = (block *)start;
    *entry = (block){ size, NULL, false };
    top = end;
    if (extend_tail) {
        return (void *)((uintptr_t)entry + sizeof(block));
    }
    if (tail != NULL) {
        tail->next = entry;
    } else {
        head = entry;
    }
    tail = entry;
    return (void *)((uintptr_t)entry + sizeof(block));
}

void alloo_free(void *ptr) {
    if (ptr == NULL) {
        return;
    }
    block *previous = NULL;
    for (block *entry = head; entry != NULL; entry = entry->next) {
        if ((uintptr_t)entry + sizeof(block) != (uintptr_t)ptr) {
            previous = entry;
            continue;
        }
        entry->free = true;
        if (previous != NULL && previous->free) {
            previous->size += sizeof(block) + entry->size;
            previous->next = entry->next;
            if (tail == entry) {
                tail = previous;
            }
            entry = previous;
        }
        if (entry->next != NULL && entry->next->free) {
            block *next = entry->next;
            entry->size += sizeof(block) + next->size;
            entry->next = next->next;
            if (tail == next) {
                tail = entry;
            }
        }
        return;
    }
}
#endif
