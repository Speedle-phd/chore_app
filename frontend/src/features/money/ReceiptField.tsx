import { useEffect, useId, useMemo, useState } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'

export type ReceiptChoice = { kind: 'keep' } | { kind: 'file'; file: File } | { kind: 'remove' }

/** Same limit as the server (middleware/recipeImageUpload.ts). */
const MAX_BYTES = 8 * 1024 * 1024

/** The receipt photo in the expense dialog: add, replace or remove; uploaded after the expense is saved. */
export function ReceiptField({ existingUrl, value, onChange }: { existingUrl: string | null; value: ReceiptChoice; onChange: (value: ReceiptChoice) => void }) {
   const id = useId()
   const [problem, setProblem] = useState<string | null>(null)
   const preview = useMemo(() => (value.kind === 'file' ? URL.createObjectURL(value.file) : null), [value])
   useEffect(() => () => {
      if (preview) URL.revokeObjectURL(preview)
   }, [preview])
   const shown = value.kind === 'file' ? preview : value.kind === 'keep' ? existingUrl : null

   return (
      <div className='space-y-2'>
         <span className='text-sm font-medium'>
            Receipt <span className='font-normal text-muted-foreground'>(optional)</span>
         </span>
         <div className='flex flex-wrap items-center gap-3'>
            {shown && <img src={shown} alt='Receipt preview' className='h-20 w-16 rounded-lg border bg-muted object-cover' />}
            <label className='inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-sm font-medium hover:bg-muted has-focus-visible:ring-3 has-focus-visible:ring-ring/50'>
               <ImagePlus className='size-4' aria-hidden />
               {shown ? 'Replace photo' : 'Add photo'}
               <input
                  type='file'
                  accept='image/png,image/jpeg,image/webp'
                  className='sr-only'
                  aria-describedby={`${id}-hint`}
                  onChange={(e) => {
                     const file = e.target.files?.[0]
                     e.target.value = ''
                     if (!file) return
                     if (file.size > MAX_BYTES) return setProblem('The photo must be 8 MB or smaller.')
                     setProblem(null)
                     onChange({ kind: 'file', file })
                  }}
               />
            </label>
            {shown && (
               <Button type='button' variant='ghost' size='sm' onClick={() => onChange(existingUrl && value.kind === 'file' ? { kind: 'keep' } : { kind: 'remove' })}>
                  <Trash2 className='text-destructive' />
                  Remove
               </Button>
            )}
         </div>
         <p id={`${id}-hint`} className={problem ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'} role={problem ? 'alert' : undefined}>
            {problem ?? 'A photo of the receipt, PNG, JPEG or WebP up to 8 MB. Only people in this household can see it.'}
         </p>
      </div>
   )
}
