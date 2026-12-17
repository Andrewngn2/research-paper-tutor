-- T0051 down script: removes what 20261118160000_research_conversations.sql creates (eleven functions and four
-- tables). It DELETES every conversation, message and citation. Run it before T0049's and T0048's down scripts.
drop function if exists public.load_citation_documents(uuid[], jsonb);
drop function if exists public.finish_message(uuid, uuid, text, text, integer);
drop function if exists public.complete_message(uuid, uuid, text, text, jsonb, uuid[], jsonb, jsonb, text, text, jsonb, integer, jsonb);
drop function if exists public.claim_message(uuid, uuid, uuid, text, text, text, integer);
drop function if exists public.get_message_by_request(uuid, uuid);
drop function if exists public.get_message(uuid, uuid);
drop function if exists public.list_conversation_messages(uuid, uuid, integer, integer);
drop function if exists public.message_view(uuid);
drop function if exists public.get_conversation(uuid, uuid);
drop function if exists public.list_conversations(uuid, integer, uuid, timestamptz, uuid);
drop function if exists public.create_conversation(uuid, uuid[], text);
drop table if exists public.message_citations;
drop table if exists public.messages;
drop table if exists public.conversation_papers;
drop table if exists public.conversations;
