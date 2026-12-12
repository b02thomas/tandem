"""The models the brain's agents run on (CONTRACTS §3). Every model is reached through senses' gateway, which holds
the sign-ins and keys: the brain only knows the gateway's address and the launch token."""

from langchain_openai import ChatOpenAI

from tandem_brain.config import Config


class Models:
    def __init__(self, config: Config) -> None:
        self._config = config

    def chat_model(self, model_id: str, **options) -> ChatOpenAI:
        """A LangChain chat model for `model_id` ("provider:model", as GET /v1/models lists it). A harness-only model
        (Claude by subscription) is refused by the gateway with the error code `use_harness`."""
        return ChatOpenAI(
            base_url=f"{self._config.senses_url}/v1",
            api_key=self._config.token,
            model=model_id,
            # The gateway speaks chat completions only (CONTRACTS §3), never the Responses API.
            use_responses_api=False,
            stream_usage=True,
            **options,
        )
