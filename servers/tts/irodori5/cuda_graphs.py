from contextlib import contextmanager

import torch


@contextmanager
def replay_velocity(model, stream):
  velocity = model.velocity
  graphs = {}
  caller = torch.cuda.current_stream(stream.device)
  stream.wait_stream(caller)

  def evaluate(x, t, conditions, latent_mask, delta_t=None, context_kv=None):
    key = (id(conditions), id(context_kv), tuple(x.shape))
    if key not in graphs:
      graphs[key] = None
      return velocity(x, t, conditions, latent_mask, delta_t=delta_t, context_kv=context_kv)

    # Upstream creates a CUDA scalar from a CPU literal when embedding time, which is illegal during capture.
    time_condition = model._timestep_condition(t, delta_t, x.dtype)
    entry = graphs[key]
    if entry is None:
      fixed_x, fixed_time, fixed_mask = x.clone(), time_condition, latent_mask.clone()
      graph = torch.cuda.CUDAGraph()
      model._timestep_condition = lambda *_: fixed_time
      try:
        graph.capture_begin(capture_error_mode="thread_local")
        try:
          result = velocity(fixed_x, t, conditions, fixed_mask, delta_t=delta_t, context_kv=context_kv)
        finally:
          graph.capture_end()
      finally:
        del model._timestep_condition
      graphs[key] = graph, fixed_x, fixed_time, fixed_mask, result
    else:
      graph, fixed_x, fixed_time, fixed_mask, result = entry
      fixed_x.copy_(x)
      fixed_time.copy_(time_condition)
      fixed_mask.copy_(latent_mask)
    graph.replay()
    return result.clone()

  with torch.cuda.stream(stream):
    model.velocity = evaluate
    try:
      yield
    finally:
      del model.velocity
      caller.wait_stream(stream)
