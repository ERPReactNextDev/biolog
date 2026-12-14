-- Add reference_number column to client_contacts table if it doesn't exist
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_name = 'client_contacts'
    AND column_name = 'reference_number'
  ) THEN
    ALTER TABLE client_contacts
    ADD COLUMN reference_number TEXT UNIQUE;

    -- Create index on reference_number for faster queries
    CREATE INDEX IF NOT EXISTS idx_client_contacts_reference_number ON client_contacts(reference_number);

    RAISE NOTICE 'Added reference_number column to client_contacts table';
  ELSE
    RAISE NOTICE 'reference_number column already exists in client_contacts table';
  END IF;
END $$;
