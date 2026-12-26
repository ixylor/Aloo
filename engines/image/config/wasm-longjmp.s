# Zig 0.17 requires a definition of the LLVM C longjmp exception tag.
.globl __c_longjmp
.tagtype __c_longjmp i32
__c_longjmp:
