"""The models the brain's agents run on (CONTRACTS §3). Every model is reached through senses' gateway, which holds
the sign-ins and keys: the brain only knows the gateway's address and the launch token."""

from typing import Any

import httpx

from tandem_brain.config import Config
from tandem_brain.errors import CommandError


class Models:
    def __init__(self, config: Config) -> None:
        self._config = config

    async def list_models(self) -> list[dict[str, Any]]:
        """Return the models Senses currently serves, including any harnessOnly route metadata."""
        try:
            async with httpx.AsyncClient(base_url=self._config.senses_url, headers={"Authorization": f"Bearer {self._config.token}"}, timeout=10) as client:
                response = await client.get("/v1/models")
        except httpx.HTTPError as error:
            raise CommandError("senses_unavailable", f"Senses did not answer ({type(error).__name__})") from None
        if not response.is_success:
            raise CommandError("senses_error", f"Senses answered {response.status_code} to /v1/models")
        payload = response.json()
        models = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(models, list) or not all(isinstance(model, dict) for model in models):
            raise CommandError("senses_error", "Senses returned an invalid model list")
        return models

    def chat_model(self, model_id: str, **options) -> Any:
        """A LangChain chat model for `model_id` ("provider:model", as GET /v1/models lists it). A harness-only model
        (Claude by subscription) is refused by the gateway with the error code `use_harness`."""
        from langchain_openai import ChatOpenAI

        return ChatOpenAI(
            base_url=f"{self._config.senses_url}/v1",
            api_key=self._config.token,
            model=model_id,
            # The gateway speaks chat completions only (CONTRACTS §3), never the Responses API.
            use_responses_api=False,
            stream_usage=True,
            **options,
        )
